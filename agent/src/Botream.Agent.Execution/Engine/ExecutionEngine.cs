using System.Collections;
using Microsoft.Extensions.Logging;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Expressions;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Engine;

/// <summary>How a block finished: normally, or because of <c>break</c>/<c>continue</c>.</summary>
public enum FlowSignal
{
    Next,
    Break,
    Continue,
}

/// <summary>
/// Runs a JSON command tree. Flow control (<c>if</c>, <c>loop</c>, <c>try</c>, <c>retry</c>, <c>break</c>,
/// <c>continue</c>) lives here; every other command is dispatched to its <see cref="ICommandExecutor"/>.
/// </summary>
public sealed partial class ExecutionEngine
{
    private readonly Dictionary<string, ICommandExecutor> _executors;
    private readonly ConditionEvaluator _conditions;
    private readonly ILogger<ExecutionEngine> _logger;
    private readonly IScreenPictureTaker? _pictures;
    private readonly IWorkQueueClient? _queues;

    public ExecutionEngine(IEnumerable<ICommandExecutor> executors, ConditionEvaluator conditions, ILogger<ExecutionEngine> logger, IScreenPictureTaker? pictures = null, IWorkQueueClient? queues = null)
    {
        _executors = executors.ToDictionary(executor => executor.CommandType, StringComparer.OrdinalIgnoreCase);
        _conditions = conditions;
        _logger = logger;
        _pictures = pictures;
        _queues = queues;
    }

    public async Task<ExecutionResult> RunAsync(IReadOnlyList<CommandNode> commands, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        ExecutionResult Completed() => new(
            ExecutionStatus.Completed,
            context.DeclaredOutputs.ToDictionary(
                name => name,
                name => context.Secrets.RedactValue(context.HasVariable(name) ? context.GetVariable(name) : null),
                StringComparer.OrdinalIgnoreCase),
            null);

        try
        {
            await ExecuteBlockAsync(commands, context, cancellationToken);
            return Completed();
        }
        // stoptask: the whole run ends at the top; --scope:task ends only the task it is in.
        catch (StopTaskException stop) when (!stop.WholeRun || context.CallDepth == 0)
        {
            context.Log(ExecutionLogLevel.Info, stop.Reason is { } reason ? $"Stopped by stoptask: {context.Secrets.Redact(reason)}" : "Stopped by stoptask");
            return Completed();
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            context.Log(ExecutionLogLevel.Warning, "Execution cancelled");
            return new ExecutionResult(ExecutionStatus.Cancelled, new Dictionary<string, object?>(), null);
        }
        catch (DslRuntimeException exception)
        {
            var message = context.Secrets.Redact(exception.Message);
            // Taken before the browsers and sessions are disposed, while the screen still shows the failure.
            var error = new ExecutionError(message, exception.Line, exception.CommandType, DateTimeOffset.Now, exception.Snapshot ?? TakeSnapshot(context), exception.Type);
            context.Log(ExecutionLogLevel.Error, $"Failed at line {exception.Line?.ToString() ?? "?"} ({exception.CommandType}): {message}");
            _logger.LogWarning("Task failed at line {Line}: {Message}", exception.Line, message);
            // The task's error handler (onerror) runs now: the screen and the variables are already kept.
            if (FindErrorHandler(commands) is { } handler)
            {
                switch (await RunErrorHandlerAsync(handler, exception, context, cancellationToken))
                {
                    case ErrorHandlerOutcome.Completed:
                        return Completed();
                    case ErrorHandlerOutcome.Cancelled:
                        return new ExecutionResult(ExecutionStatus.Cancelled, new Dictionary<string, object?>(), null);
                }
            }
            return new ExecutionResult(ExecutionStatus.Failed, new Dictionary<string, object?>(), error);
        }
        finally
        {
            // Browsers and other per-run resources never outlive the run.
            await context.DisposeResourcesAsync();
        }
    }

    /// <summary>The variables and the screen at the moment of an unhandled error; a picture that cannot be taken is left out.</summary>
    private FailureSnapshot TakeSnapshot(TaskExecutionContext context)
    {
        ScreenPicture? screen = null;
        try
        {
            screen = _pictures?.TakeScreen();
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "No screen picture for the failed run");
        }
        return new FailureSnapshot(ExecutionDebugger.Snapshot(context), screen);
    }

    public async Task<FlowSignal> ExecuteBlockAsync(IReadOnlyList<CommandNode> commands, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        foreach (var command in commands)
        {
            if (command.Disabled) continue;
            cancellationToken.ThrowIfCancellationRequested();
            await context.Control.WaitIfPausedAsync(cancellationToken);
            if (context.Debugger is { } debugger) await debugger.BeforeCommandAsync(command, context, cancellationToken);
            context.CommandStarting?.Invoke(command);
            var signal = await ExecuteCommandAsync(command, context, cancellationToken);
            if (signal != FlowSignal.Next) return signal;
        }
        return FlowSignal.Next;
    }

    private async Task<FlowSignal> ExecuteCommandAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken) =>
        // --onerror:continue: a failure (after the --retry attempts) is logged and the task goes on.
        ContinuesOnError(command)
            ? await ContinueOnErrorAsync(command, context, cancellationToken)
            : await ExecuteCommandCoreAsync(command, context, cancellationToken);

    private async Task<FlowSignal> ExecuteCommandCoreAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        context.CurrentCommand = command;
        try
        {
            switch (command.Type)
            {
                case "step":
                    // A step only groups commands: they run in order; break/continue pass through to the loop around it.
                    return await InBlockAsync(context, () => ExecuteBlockAsync(command.Body ?? [], context, cancellationToken));
                case "if":
                    return await InBlockAsync(context, () => RunIfAsync(command, context, cancellationToken));
                case "loop":
                    return await InBlockAsync(context, () => RunLoopAsync(command, context, cancellationToken));
                case "try":
                    return await InBlockAsync(context, () => RunTryAsync(command, context, cancellationToken));
                case "retry":
                    return await InBlockAsync(context, () => RunRetryAsync(command, context, cancellationToken));
                case "onerror":
                    // The task error handler does not run in the normal flow (see RunErrorHandlerAsync).
                    return FlowSignal.Next;
                case "break":
                    return FlowSignal.Break;
                case "continue":
                    return FlowSignal.Continue;
                case "throw":
                    throw new DslRuntimeException(ThrowMessage(command, context)) { Type = ThrowType(command, context) };
            }

            if (!_executors.TryGetValue(command.Type, out var executor))
            {
                throw new CommandNotSupportedException($"Command '{command.Type}' is not supported by this agent version");
            }
            await ExecuteWithRetryAsync(executor, command, context, cancellationToken);
            return FlowSignal.Next;
        }
        catch (DslRuntimeException exception) when (exception.Line is null && exception.CommandType is null)
        {
            exception.Line = command.Line;
            exception.CommandType = command.Type;
            if (context.Debugger is { } debugger) await debugger.OnErrorAsync(exception, command, context, cancellationToken);
            throw;
        }
        catch (Exception exception) when (exception is not DslRuntimeException and not OperationCanceledException and not StopTaskException)
        {
            var error = new DslRuntimeException(exception.Message, exception) { Line = command.Line, CommandType = command.Type };
            if (context.Debugger is { } debugger) await debugger.OnErrorAsync(error, command, context, cancellationToken);
            throw error;
        }
    }

    /// <summary>
    /// <c>throw --message</c>: the message; without one (inside a catch section) the caught error's
    /// message, so the error goes on to the next catch outside.
    /// </summary>
    private static string ThrowMessage(CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("message") is not null)
        {
            var message = command.Text(context, "message").Trim();
            return message.Length > 0 ? message : "Error thrown by the task";
        }
        return context.CaughtError is { } error && error.TryGetValue("Message", out var caught)
            ? ValueConverter.ToText(caught)
            : "Error thrown by the task";
    }

    /// <summary>
    /// <c>throw --type</c>: business (the default: the task author states a rule is broken) or
    /// system. Without a message inside a catch section, the caught error keeps its type.
    /// </summary>
    private static ErrorType ThrowType(CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("type") is not null)
        {
            var name = command.Text(context, "type").Trim();
            return Enum.TryParse<ErrorType>(name, ignoreCase: true, out var type) ? type : throw new DslRuntimeException($"Unknown --type '{name}'. Use business or system");
        }
        if (command.Param("message") is null && context.CaughtError is { } error
            && error.TryGetValue("Type", out var caught) && Enum.TryParse<ErrorType>(ValueConverter.ToText(caught), ignoreCase: true, out var caughtType))
        {
            return caughtType;
        }
        return ErrorType.Business;
    }
    /// <summary>Runs a block command one level deeper (the debugger steps over or into it by this depth).</summary>
    private static async Task<FlowSignal> InBlockAsync(TaskExecutionContext context, Func<Task<FlowSignal>> run)
    {
        context.BlockDepth++;
        try
        {
            return await run();
        }
        finally
        {
            context.BlockDepth--;
        }
    }

    /// <summary>
    /// Commands that work with screens, files and the network: without <c>--retry</c> they try once
    /// more after a passing problem (see <see cref="TransientProblems"/>). <c>--retry:0</c> turns it off.
    /// </summary>
    /// Mail, REST and database commands are not here: their request may have reached the other side.
    private static readonly HashSet<string> AutoRetryCommands = new(StringComparer.OrdinalIgnoreCase)
    {
        "capture", "desktop", "image", "sap", "mouse", "sendkeys", "browser", "window",
        "excel", "csv", "pdf", "file", "folder", "zip", "xml", "json",
    };

    /// <summary>
    /// Actions that must not happen twice (a click may submit a form): they are only tried again
    /// after problems that mean they did not happen at all (see <see cref="NotDoneProblems"/>).
    /// </summary>
    private static readonly HashSet<string> OnceOnlyActions = new(StringComparer.OrdinalIgnoreCase)
    {
        "click", "doubleclick", "rightclick", "submit", "sendkeys", "keys", "check", "uncheck", "select", "selectindex", "appendtext", "upload", "download", "drag", "press", "close", "transaction", "send",
    };

    /// <summary>Problems that stop an action before it happens: the target was covered, gone for a moment or not reachable.</summary>
    private static readonly string[] NotDoneProblems =
    [
        "intercepts pointer events",
        "is not attached to the dom",
        "element is not attached",
        "detached from the dom",
        "elementnotavailable",
        "element not available",
        "being used by another process",
    ];

    /// <summary>The pause before the automatic second try: a page finishes loading, a file is let go.</summary>
    public static TimeSpan AutoRetryDelay { get; set; } = TimeSpan.FromSeconds(1.5);

    /// <summary>
    /// What passes by itself, in the exception chain's messages: a page navigating or re-rendering
    /// while it is used, an overlay over the target for a moment, a file another program holds, a
    /// dropped connection, a UI element that is being rebuilt. "Not found" is not here: waiting for
    /// an element already took its timeout (and self-healing handles changed elements).
    /// </summary>
    private static readonly string[] TransientProblems =
    [
        "execution context was destroyed",
        "frame was detached",
        "is not attached to the dom",
        "element is not attached",
        "detached from the dom",
        "intercepts pointer events",
        "navigation interrupted",
        "interrupted by another navigation",
        "net::err_network_changed",
        "net::err_connection_reset",
        "net::err_connection_closed",
        "net::err_internet_disconnected",
        "being used by another process",
        "cannot access the file",
        "elementnotavailable",
        "element not available",
        "an existing connection was forcibly closed",
        "connection reset",
        "temporarily unavailable",
        "the remote party closed the connection",
    ];

    private static readonly string[] TransientTypes = ["HttpRequestException", "SocketException", "COMException", "ElementNotAvailableException"];

    /// <summary>
    /// Whether trying again may well work (see <see cref="TransientProblems"/>); for an action that must
    /// not happen twice, only when the problem means it did not happen (see <see cref="NotDoneProblems"/>).
    /// </summary>
    public static bool IsTransient(Exception exception, bool onceOnly = false)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            var message = current.Message.ToLowerInvariant();
            if (onceOnly)
            {
                if (NotDoneProblems.Any(message.Contains) || current.GetType().Name == "ElementNotAvailableException") return true;
                continue;
            }
            if (TransientTypes.Contains(current.GetType().Name)) return true;
            if (current is IOException { HResult: unchecked((int)0x80070020) or unchecked((int)0x80070021) }) return true; // sharing / lock violation
            if (TransientProblems.Any(message.Contains)) return true;
        }
        return false;
    }

    /// <summary>
    /// Runs a command, retrying on failure per <c>--retry</c> / <c>--retryinterval</c> (seconds); without
    /// <c>--retry</c>, screen, file and network commands try once more after a passing problem.
    /// </summary>
    private static async Task ExecuteWithRetryAsync(ICommandExecutor executor, CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var explicitRetry = command.Param("retry") is not null;
        var retries = explicitRetry ? (int)command.Number(context, "retry", 0) : AutoRetryCommands.Contains(command.Type) ? 1 : 0;
        var interval = explicitRetry || command.Param("retryinterval") is not null ? TimeSpan.FromSeconds((double)command.Number(context, "retryinterval", 1)) : AutoRetryDelay;
        // As written (actions are names, not variables): reading it must not fail before the command runs.
        var action = command.Param("action")?.Trim() ?? string.Empty;
        // sendkeys and mouse act by themselves; other commands by their action.
        var onceOnly = command.Type is "sendkeys" or "mouse" || OnceOnlyActions.Contains(action);
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                await executor.ExecuteAsync(command, context, cancellationToken);
                if (attempt > 0 && !explicitRetry) context.Log(ExecutionLogLevel.Info, "The second try worked");
                return;
            }
            // Business errors (a rule of the process, e.g. from a called task) are not cured by trying again.
            // Nor are errors after which the action may already have happened (a mail the server may have taken).
            catch (Exception exception) when (attempt < retries && exception is not OperationCanceledException and not CommandNotSupportedException and not StopTaskException and not DslRuntimeException { Type: ErrorType.Business }
                and not DslRuntimeException { Retryable: false }
                && (explicitRetry || IsTransient(exception, onceOnly)))
            {
                var problem = context.Secrets.Redact(exception.Message.Split('\n')[0]);
                context.Log(ExecutionLogLevel.Warning, explicitRetry
                    ? $"Attempt {attempt + 1} of {retries + 1} failed: {problem}. Retrying in {interval.TotalSeconds:0.##}s"
                    : $"A passing problem: {problem}. Trying once more in {interval.TotalSeconds:0.##}s (--retry:0 turns this off)");
                await Task.Delay(interval, cancellationToken);
            }
        }
    }

    private async Task<FlowSignal> RunIfAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (await _conditions.EvaluateAsync(command.Params, context, cancellationToken, command.Formulas))
        {
            return await ExecuteBlockAsync(command.Body ?? [], context, cancellationToken);
        }
        foreach (var clause in command.Branches ?? [])
        {
            context.CurrentCommand = clause;
            var matches = clause.Type == "else" || await _conditions.EvaluateAsync(clause.Params, context, cancellationToken, clause.Formulas);
            if (matches) return await ExecuteBlockAsync(clause.Body ?? [], context, cancellationToken);
        }
        return FlowSignal.Next;
    }

    private async Task<FlowSignal> RunLoopAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var body = command.Body ?? [];
        var variable = command.Param("variable");
        // --index: the round's position, starting at 0 (older servers never send it).
        var index = command.Param("index");
        var round = 0;
        var measure = command.Bool(context, "measure", false);

        async Task<bool> IterationAsync(object? item)
        {
            if (variable is not null) context.SetVariable(variable, item);
            if (index is not null) context.SetVariable(index, (decimal)round);
            round++;
            var signal = measure
                ? await MeasuredAsync(command, context, () => ExecuteBlockAsync(body, context, cancellationToken))
                : await ExecuteBlockAsync(body, context, cancellationToken);
            context.CurrentCommand = command;
            return signal != FlowSignal.Break;
        }

        switch (command.Required("type"))
        {
            case "range":
                var from = command.Number(context, "from");
                var to = command.Number(context, "to");
                var step = command.Number(context, "step", 1);
                if (step == 0) throw new DslRuntimeException("--step cannot be 0");
                for (var i = from; step > 0 ? i <= to : i >= to; i += step)
                {
                    if (!await IterationAsync(i)) break;
                }
                break;
            case "list":
                var list = command.Value(context, "list") as IEnumerable
                    ?? throw new DslRuntimeException("--list must be a list variable");
                foreach (var item in list.Cast<object?>().ToList())
                {
                    if (!await IterationAsync(item)) break;
                }
                break;
            case "datatable":
                // Each row as a record ($row.Column$); the rows are fixed when the loop starts.
                if (command.Param("table") is null) throw new DslRuntimeException("Missing required parameter --table");
                var table = DataTableValue.From(command.Value(context, "table"));
                foreach (var row in table.ToList())
                {
                    if (!await IterationAsync(row)) break;
                }
                break;
            case "condition":
                if (CheckAfter(command))
                {
                    // --check:after (do-while): the body runs once before the condition is first tested.
                    do
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        if (!await IterationAsync(null)) break;
                    }
                    while (await _conditions.EvaluateAsync(command.Params, context, cancellationToken, command.Formulas));
                    break;
                }
                while (await _conditions.EvaluateAsync(command.Params, context, cancellationToken, command.Formulas))
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    if (!await IterationAsync(null)) break;
                }
                break;
            case "eachfile":
                foreach (var file in EnumerateEntries(command, context, files: true))
                {
                    if (!await IterationAsync(FileRecord(new FileInfo(file)))) break;
                }
                break;
            case "eachfolder":
                foreach (var folder in EnumerateEntries(command, context, files: false))
                {
                    if (!await IterationAsync(FolderRecord(new DirectoryInfo(folder)))) break;
                }
                break;
            case "excelrows":
                var excelSession = context.GetSession<object>(ExcelSession.Kind, command.Text(context, "session"));
                var rowSheetName = command.Param("sheet") is null ? null : command.Text(context, "sheet");
                // A workbook opened with --engine:excel gives its rows through Microsoft Excel.
                var excelRows = excelSession is ExcelAppSession excelApp
                    ? excelApp.Rows(rowSheetName, command.Bool(context, "header", true))
                    : Excel.Rows(
                        rowSheetName is null ? ((ExcelSession)excelSession).Sheet : Excel.Sheet(((ExcelSession)excelSession).Workbook, rowSheetName),
                        command.Bool(context, "header", true));
                foreach (var row in excelRows)
                {
                    if (!await IterationAsync(row)) break;
                }
                break;
            case "queue":
                await RunQueueLoopAsync(command, context, cancellationToken);
                break;
            default:
                throw new DslRuntimeException($"Unknown loop type '{command.Param("type")}'");
        }
        return FlowSignal.Next;
    }

    /// <summary>
    /// <c>loop --measure:true</c>: one performance record per round, timed around the body. The
    /// units and the human time are read after the round (they may use what the round computed,
    /// e.g. <c>--unitcount:$order.Lines.Count$</c>); a round that fails is recorded as such and the
    /// error goes on. Rounds that run without a sink (no server) are not recorded.
    /// </summary>
    private static async Task<FlowSignal> MeasuredAsync(CommandNode command, TaskExecutionContext context, Func<Task<FlowSignal>> round)
    {
        var startedAt = DateTimeOffset.Now;
        var succeeded = false;
        try
        {
            var signal = await round();
            succeeded = true;
            return signal;
        }
        catch (OperationCanceledException)
        {
            throw; // a cancelled round is not a measurement
        }
        finally
        {
            if (context.Performance is { } sink)
            {
                var completedAt = DateTimeOffset.Now;
                context.CurrentCommand = command;
                try
                {
                    var unitCount = Math.Max(0, (int)command.Number(context, "unitcount", 1));
                    var humanPerUnit = command.Param("humanseconds") is null ? 0 : (double)command.Number(context, "humanseconds", 0);
                    var businessUnit = command.Param("businessunit") is null ? null : command.Text(context, "businessunit").Trim();
                    sink.Write(new PerformanceEntry(command.Line, startedAt, completedAt, unitCount, Math.Max(0, humanPerUnit) * unitCount, string.IsNullOrEmpty(businessUnit) ? null : businessUnit, succeeded));
                }
                catch (DslRuntimeException exception)
                {
                    // Bad figures must not hide the round's own outcome; the round is kept with the defaults.
                    context.Log(ExecutionLogLevel.Warning, $"The round was recorded without its figures: {exception.Message}");
                    sink.Write(new PerformanceEntry(command.Line, startedAt, completedAt, 1, 0, null, succeeded));
                }
            }
        }
    }

    /// <summary>
    /// <c>loop --type:queue</c>: one work item per round until the queue is empty. A round that
    /// ends normally completes its item (unless the body completed or failed it itself); a round
    /// that fails with a task error fails the item (the server puts it back while retries are
    /// left) and the loop goes on with the next item, so one bad invoice never stops the batch.
    /// </summary>
    private async Task RunQueueLoopAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var queues = _queues ?? throw new CommandNotSupportedException("Work queues need a connection to the Botream server");
        var queue = command.Text(context, "queue");
        var variable = command.Required("variable");
        var index = command.Param("index");
        var body = command.Body ?? [];
        var measure = command.Bool(context, "measure", false);
        var processed = 0;
        var failed = 0;
        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var item = await QueueExecutor.Checked(queues.NextAsync(queue, cancellationToken));
            if (item is null) break;
            var record = QueueExecutor.ToRecord(item);
            context.SetVariable(variable, record);
            if (index is not null) context.SetVariable(index, (decimal)(processed + failed));
            context.Log(ExecutionLogLevel.Info, $"Processing item {item.Id}{(item.Reference is null ? string.Empty : $" '{item.Reference}'")} of queue '{queue}' (attempt {item.Attempt})");

            FlowSignal signal;
            // Errors of the round are handled here (the debugger does not stop at them).
            context.CatchDepth++;
            try
            {
                signal = measure
                    ? await MeasuredAsync(command, context, () => ExecuteBlockAsync(body, context, cancellationToken))
                    : await ExecuteBlockAsync(body, context, cancellationToken);
            }
            catch (DslRuntimeException exception)
            {
                var message = context.Secrets.Redact(exception.Message);
                // A business error (bad data) is final; a technical one gets the queue's retries.
                var retried = await QueueExecutor.Checked(queues.FailAsync(item.Id, $"Line {exception.Line?.ToString() ?? "?"}: {message}", exception.Type != ErrorType.Business, cancellationToken));
                context.CurrentCommand = command;
                context.Log(ExecutionLogLevel.Warning, $"Item {item.Id} failed at line {exception.Line?.ToString() ?? "?"} ({exception.Type.ToString().ToLowerInvariant()} error): {message}{(retried ? " (back in the queue for another try)" : string.Empty)}");
                failed++;
                continue;
            }
            finally
            {
                context.CatchDepth--;
            }

            context.CurrentCommand = command;
            if (Equals(record["Status"], "InProgress"))
            {
                await QueueExecutor.Checked(queues.CompleteAsync(item.Id, null, cancellationToken));
                record["Status"] = "Completed";
            }
            if (Equals(record["Status"], "Completed")) processed++;
            else failed++; // failed by the round itself (queue --action:fail)
            if (signal == FlowSignal.Break) break;
        }
        context.Log(ExecutionLogLevel.Info, $"Queue '{queue}': {processed + failed} round(s), {processed} completed, {failed} failed");
    }

    private static IEnumerable<string> EnumerateEntries(CommandNode command, TaskExecutionContext context, bool files)
    {
        var folder = command.Text(context, "folder");
        if (!Directory.Exists(folder)) throw new DslRuntimeException($"Folder not found: {folder}");
        var option = command.Bool(context, "subfolder", false) ? SearchOption.AllDirectories : SearchOption.TopDirectoryOnly;
        var entries = files
            ? Directory.EnumerateFiles(folder, command.Text(context, "filter", "*.*"), option)
            : Directory.EnumerateDirectories(folder, "*", option);
        return entries.Order(StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// <summary>Record exposed as the loop variable of <c>eachfile</c> and by <c>file --action:getinfo</c>.</summary>
    public static Dictionary<string, object?> FileRecord(FileInfo file)
    {
        var record = ValueConverter.NewRecord();
        record["Name"] = file.Name;
        record["NameWithoutExtension"] = Path.GetFileNameWithoutExtension(file.Name);
        record["Extension"] = file.Extension;
        record["Path"] = file.FullName;
        record["Directory"] = file.DirectoryName;
        record["Size"] = (decimal)file.Length;
        record["CreatedDate"] = file.CreationTime;
        record["ModifiedDate"] = file.LastWriteTime;
        return record;
    }

    public static Dictionary<string, object?> FolderRecord(DirectoryInfo folder)
    {
        var record = ValueConverter.NewRecord();
        record["Name"] = folder.Name;
        record["Path"] = folder.FullName;
        record["Parent"] = folder.Parent?.FullName;
        record["FileCount"] = (decimal)folder.EnumerateFiles().Count();
        record["CreatedDate"] = folder.CreationTime;
        return record;
    }

    /// <summary><c>loop --type:condition --check</c>: true for <c>after</c> (do-while); <c>before</c> is the default.</summary>
    private static bool CheckAfter(CommandNode command)
    {
        var check = command.Param("check")?.Trim();
        if (string.IsNullOrEmpty(check) || check.Equals("before", StringComparison.OrdinalIgnoreCase)) return false;
        if (check.Equals("after", StringComparison.OrdinalIgnoreCase)) return true;
        throw new DslRuntimeException($"Unknown --check '{check}'. Use before or after");
    }

    /// <summary>
    /// <c>retry --times --interval --until</c>: runs the body; when a command in it fails, waits
    /// <c>--interval</c> seconds and runs the whole body again, up to <c>--times</c> attempts in all.
    /// With <c>--until</c> an attempt whose body went through but left the condition false counts as
    /// failed too. The last attempt's error goes on as usual (to an enclosing catch). Business errors,
    /// errors after which the action may already have happened (<see cref="DslRuntimeException.Retryable"/>)
    /// and commands this agent cannot run are not retried. break/continue leave the block at once.
    /// </summary>
    private async Task<FlowSignal> RunRetryAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var times = command.Param("times") is null ? 3m : command.Number(context, "times");
        if (times < 1 || times != decimal.Truncate(times)) throw new DslRuntimeException($"--times must be a whole number, 1 or more (got {times})");
        var interval = command.Param("interval") is null ? 1m : command.Number(context, "interval");
        if (interval < 0) throw new DslRuntimeException("--interval cannot be negative");
        var until = command.Param("until");
        var body = command.Body ?? [];
        var attempts = (int)times;

        for (var attempt = 1; ; attempt++)
        {
            var last = attempt >= attempts;
            string problem;
            // Errors of an attempt that is not the last are handled here, so the debugger does not stop at them.
            var handling = !last;
            if (handling) context.CatchDepth++;
            try
            {
                var signal = await ExecuteBlockAsync(body, context, cancellationToken);
                context.CurrentCommand = command;
                if (signal != FlowSignal.Next || until is null) return signal;
                if (ConditionEvaluator.EvaluateExpression(until, context)) return FlowSignal.Next;
                problem = $"--until is still false: {until}";
                if (last) throw new DslRuntimeException($"The retry condition was still false after {attempts} attempt{(attempts == 1 ? string.Empty : "s")}: {until}");
            }
            catch (DslRuntimeException exception) when (!last)
            {
                if (exception.Type == ErrorType.Business || !exception.Retryable || exception is CommandNotSupportedException)
                {
                    // Not retried: the error goes on now, and the debugger may stop at it.
                    context.CatchDepth--;
                    handling = false;
                    context.CurrentCommand = command;
                    if (context.Debugger is { } debugger) await debugger.OnErrorAsync(exception, command, context, cancellationToken);
                    throw;
                }
                problem = $"{context.Secrets.Redact(exception.Message.Split('\n')[0])} (line {exception.Line?.ToString() ?? "?"})";
            }
            finally
            {
                if (handling) context.CatchDepth--;
            }

            context.CurrentCommand = command;
            await Task.Delay(TimeSpan.FromSeconds((double)interval), cancellationToken);
            context.Log(ExecutionLogLevel.Warning, $"Attempt {attempt + 1} of {attempts} after: {problem}");
        }
    }

    /// <summary>
    /// try / catch / finally. The finally section runs after the try (and catch) section whether
    /// it succeeded, failed, or left with break/continue; an error then continues after finally.
    /// A break/continue or an error inside finally replaces what came before (as in JavaScript).
    /// A cancelled run skips finally: no further command may run.
    /// </summary>
    private async Task<FlowSignal> RunTryAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var finallyClause = command.Branches?.FirstOrDefault(clause => clause.Type == "finally");
        if (finallyClause is null) return await RunTryCatchAsync(command, context, cancellationToken);

        FlowSignal signal;
        try
        {
            signal = await RunTryCatchAsync(command, context, cancellationToken);
        }
        catch (DslRuntimeException exception)
        {
            context.Log(ExecutionLogLevel.Debug, $"Running finally before the error at line {exception.Line?.ToString() ?? "?"} goes on");
            var afterError = await RunFinallyAsync(finallyClause, command, context, cancellationToken);
            if (afterError != FlowSignal.Next) return afterError;
            throw;
        }
        catch (StopTaskException)
        {
            // stoptask ends the run, but cleaning up (closing a browser or a workbook) still happens.
            await RunFinallyAsync(finallyClause, command, context, cancellationToken);
            throw;
        }
        var afterSuccess = await RunFinallyAsync(finallyClause, command, context, cancellationToken);
        return afterSuccess != FlowSignal.Next ? afterSuccess : signal;
    }

    private async Task<FlowSignal> RunFinallyAsync(CommandNode clause, CommandNode owner, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        context.CurrentCommand = clause;
        var signal = await ExecuteBlockAsync(clause.Body ?? [], context, cancellationToken);
        context.CurrentCommand = owner;
        return signal;
    }

    private async Task<FlowSignal> RunTryCatchAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var handler = command.Branches?.FirstOrDefault(clause => clause.Type == "catch");
        if (handler is null) return await ExecuteBlockAsync(command.Body ?? [], context, cancellationToken);

        DslRuntimeException exception;
        // Errors in the try section are handled here, so the debugger does not stop at them.
        context.CatchDepth++;
        try
        {
            return await ExecuteBlockAsync(command.Body ?? [], context, cancellationToken);
        }
        catch (DslRuntimeException caught)
        {
            exception = caught;
        }
        finally
        {
            context.CatchDepth--;
        }

        // A catch for one error type lets the other type pass on to an outer catch (after finally).
        if (handler.Param("errortype") is { } wanted && !string.IsNullOrWhiteSpace(wanted) && !wanted.Trim().Equals(exception.Type.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            if (!Enum.TryParse<ErrorType>(wanted.Trim(), ignoreCase: true, out _)) throw new DslRuntimeException($"Unknown --errortype '{wanted.Trim()}'. Use business or system") { Line = handler.Line, CommandType = handler.Type };
            context.Log(ExecutionLogLevel.Debug, $"The catch at line {handler.Line?.ToString() ?? "?"} handles {wanted.Trim().ToLowerInvariant()} errors only; the {exception.Type.ToString().ToLowerInvariant()} error at line {exception.Line?.ToString() ?? "?"} goes on");
            throw exception;
        }

        var message = context.Secrets.Redact(exception.Message);
        var error = ErrorRecord(exception, message);
        if (handler.Param("error") is { } errorVariable) context.SetVariable(errorVariable, error);
        // Tasks from servers before catch declared its error variable read a built-in $error$.
        else if (context.ImplicitErrorVariable) context.SetVariable("error", error);
        if (handler.Param("errormessage") is { } messageVariable) context.SetVariable(messageVariable, message);
        if (handler.Param("errorline") is { } lineVariable) context.SetVariable(lineVariable, error["CommandLine"]);

        context.CurrentCommand = handler;
        context.Log(ExecutionLogLevel.Warning, $"Error at line {exception.Line?.ToString() ?? "?"} handled by catch: {exception.Message}");
        // A bare throw in this section passes this error on (nested catches restore the outer one).
        var outer = context.CaughtError;
        context.CaughtError = error;
        try
        {
            return await ExecuteBlockAsync(handler.Body ?? [], context, cancellationToken);
        }
        finally
        {
            context.CaughtError = outer;
        }
    }
}
