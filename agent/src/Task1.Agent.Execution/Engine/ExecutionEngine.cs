using System.Collections;
using Microsoft.Extensions.Logging;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Commands;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Expressions;
using Task1.Agent.Execution.Variables;

namespace Task1.Agent.Execution.Engine;

/// <summary>How a block finished: normally, or because of <c>break</c>/<c>continue</c>.</summary>
public enum FlowSignal
{
    Next,
    Break,
    Continue,
}

/// <summary>
/// Runs a JSON command tree. Flow control (<c>if</c>, <c>loop</c>, <c>try</c>, <c>break</c>,
/// <c>continue</c>) lives here; every other command is dispatched to its <see cref="ICommandExecutor"/>.
/// </summary>
public sealed class ExecutionEngine
{
    private readonly Dictionary<string, ICommandExecutor> _executors;
    private readonly ConditionEvaluator _conditions;
    private readonly ILogger<ExecutionEngine> _logger;

    public ExecutionEngine(IEnumerable<ICommandExecutor> executors, ConditionEvaluator conditions, ILogger<ExecutionEngine> logger)
    {
        _executors = executors.ToDictionary(executor => executor.CommandType, StringComparer.OrdinalIgnoreCase);
        _conditions = conditions;
        _logger = logger;
    }

    public async Task<ExecutionResult> RunAsync(IReadOnlyList<CommandNode> commands, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        try
        {
            await ExecuteBlockAsync(commands, context, cancellationToken);
            var outputs = context.DeclaredOutputs.ToDictionary(
                name => name,
                name => context.Secrets.RedactValue(context.HasVariable(name) ? context.GetVariable(name) : null),
                StringComparer.OrdinalIgnoreCase);
            return new ExecutionResult(ExecutionStatus.Completed, outputs, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            context.Log(ExecutionLogLevel.Warning, "Execution cancelled");
            return new ExecutionResult(ExecutionStatus.Cancelled, new Dictionary<string, object?>(), null);
        }
        catch (DslRuntimeException exception)
        {
            var message = context.Secrets.Redact(exception.Message);
            var error = new ExecutionError(message, exception.Line, exception.CommandType, DateTimeOffset.Now);
            context.Log(ExecutionLogLevel.Error, $"Failed at line {exception.Line?.ToString() ?? "?"} ({exception.CommandType}): {message}");
            _logger.LogWarning("Task failed at line {Line}: {Message}", exception.Line, message);
            return new ExecutionResult(ExecutionStatus.Failed, new Dictionary<string, object?>(), error);
        }
        finally
        {
            // Browsers and other per-run resources never outlive the run.
            await context.DisposeResourcesAsync();
        }
    }

    public async Task<FlowSignal> ExecuteBlockAsync(IReadOnlyList<CommandNode> commands, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        foreach (var command in commands)
        {
            if (command.Disabled) continue;
            cancellationToken.ThrowIfCancellationRequested();
            await context.Control.WaitIfPausedAsync(cancellationToken);
            context.CommandStarting?.Invoke(command);
            var signal = await ExecuteCommandAsync(command, context, cancellationToken);
            if (signal != FlowSignal.Next) return signal;
        }
        return FlowSignal.Next;
    }

    private async Task<FlowSignal> ExecuteCommandAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        context.CurrentCommand = command;
        try
        {
            switch (command.Type)
            {
                case "step":
                    // A step only groups commands: they run in order; break/continue pass through to the loop around it.
                    return await ExecuteBlockAsync(command.Body ?? [], context, cancellationToken);
                case "if":
                    return await RunIfAsync(command, context, cancellationToken);
                case "loop":
                    return await RunLoopAsync(command, context, cancellationToken);
                case "try":
                    return await RunTryAsync(command, context, cancellationToken);
                case "break":
                    return FlowSignal.Break;
                case "continue":
                    return FlowSignal.Continue;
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
            throw;
        }
        catch (Exception exception) when (exception is not DslRuntimeException and not OperationCanceledException)
        {
            throw new DslRuntimeException(exception.Message, exception) { Line = command.Line, CommandType = command.Type };
        }
    }

    /// <summary>Runs a command, retrying on failure per <c>--retry</c> / <c>--retryinterval</c> (seconds).</summary>
    private static async Task ExecuteWithRetryAsync(ICommandExecutor executor, CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var retries = (int)command.Number(context, "retry", 0);
        var interval = TimeSpan.FromSeconds((double)command.Number(context, "retryinterval", 1));
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                await executor.ExecuteAsync(command, context, cancellationToken);
                return;
            }
            catch (Exception exception) when (attempt < retries && exception is not OperationCanceledException and not CommandNotSupportedException)
            {
                context.Log(ExecutionLogLevel.Warning, $"Attempt {attempt + 1} of {retries + 1} failed: {exception.Message}. Retrying in {interval.TotalSeconds:0.##}s");
                await Task.Delay(interval, cancellationToken);
            }
        }
    }

    private async Task<FlowSignal> RunIfAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (await _conditions.EvaluateAsync(command.Params, context, cancellationToken))
        {
            return await ExecuteBlockAsync(command.Body ?? [], context, cancellationToken);
        }
        foreach (var clause in command.Branches ?? [])
        {
            context.CurrentCommand = clause;
            var matches = clause.Type == "else" || await _conditions.EvaluateAsync(clause.Params, context, cancellationToken);
            if (matches) return await ExecuteBlockAsync(clause.Body ?? [], context, cancellationToken);
        }
        return FlowSignal.Next;
    }

    private async Task<FlowSignal> RunLoopAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var body = command.Body ?? [];
        var variable = command.Param("variable");

        async Task<bool> IterationAsync(object? item)
        {
            if (variable is not null) context.SetVariable(variable, item);
            var signal = await ExecuteBlockAsync(body, context, cancellationToken);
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
            case "condition":
                while (await _conditions.EvaluateAsync(command.Params, context, cancellationToken))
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
                var workbook = context.GetSession<ExcelSession>(ExcelSession.Kind, command.Text(context, "session"));
                var rowSheet = command.Param("sheet") is null ? workbook.Sheet : Excel.Sheet(workbook.Workbook, command.Text(context, "sheet"));
                foreach (var row in Excel.Rows(rowSheet, command.Bool(context, "header", true)))
                {
                    if (!await IterationAsync(row)) break;
                }
                break;
            default:
                throw new DslRuntimeException($"Unknown loop type '{command.Param("type")}'");
        }
        return FlowSignal.Next;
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

    private async Task<FlowSignal> RunTryAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        try
        {
            return await ExecuteBlockAsync(command.Body ?? [], context, cancellationToken);
        }
        catch (DslRuntimeException exception)
        {
            var handler = command.Branches?.FirstOrDefault(clause => clause.Type == "catch");
            if (handler is null) throw;

            var message = context.Secrets.Redact(exception.Message);
            var error = ValueConverter.NewRecord();
            error["Message"] = message;
            error["CommandLine"] = exception.Line is { } line ? (decimal)line : null;
            error["CommandType"] = exception.CommandType;
            error["Timestamp"] = DateTime.Now;
            context.SetVariable("error", error);
            if (handler.Param("errormessage") is { } messageVariable) context.SetVariable(messageVariable, message);
            if (handler.Param("errorline") is { } lineVariable) context.SetVariable(lineVariable, error["CommandLine"]);

            context.CurrentCommand = handler;
            context.Log(ExecutionLogLevel.Warning, $"Error at line {exception.Line?.ToString() ?? "?"} handled by catch: {exception.Message}");
            return await ExecuteBlockAsync(handler.Body ?? [], context, cancellationToken);
        }
    }
}
