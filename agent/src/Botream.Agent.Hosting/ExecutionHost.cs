using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Extensions.Logging;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Hosting;

/// <summary>Where execution events go: the server connection (or a fake in tests).</summary>
public interface IAgentChannel
{
    /// <summary>Emits an event and waits for the server's acknowledgement; false when it failed.</summary>
    Task<bool> EmitAsync(string eventName, object payload, CancellationToken cancellationToken);
}

/// <summary>Protocol event names; must match AGENT_EVENTS in @botream/shared.</summary>
public static class AgentEvents
{
    public const string Heartbeat = "agent:heartbeat";
    /// <summary>The server issues the agent its own secret (<c>{ secret }</c>, acknowledged with <c>{ ok }</c>).</summary>
    public const string Secret = "agent:secret";
    public const string Execute = "task:execute";
    public const string Cancel = "task:cancel";
    public const string Status = "task:status";
    public const string Log = "task:log";
    public const string Complete = "task:complete";
    public const string Debug = "task:debug";
    public const string DebugState = "task:debug:state";
    public const string Performance = "task:performance";
    public const string Healing = "task:healing";
    public const string Elements = "task:elements";
    public const string CaptureWebStart = "capture:web:start";
    public const string CaptureWebCancel = "capture:web:cancel";
    /// <summary>Server → agent: the Extract data wizard's live preview (ack: { count, rows, url, title } or { reason }).</summary>
    public const string CaptureWebPreview = "capture:web:preview";
    public const string CaptureWebResult = "capture:web:result";
    public const string CaptureRecordFinish = "capture:record:finish";
    public const string CaptureDesktopStart = "capture:desktop:start";
    public const string CaptureDesktopCancel = "capture:desktop:cancel";
    public const string CaptureDesktopResult = "capture:desktop:result";
    public const string CaptureRegionStart = "capture:region:start";
    public const string CaptureRegionCancel = "capture:region:cancel";
    public const string CaptureRegionResult = "capture:region:result";
    public const string WindowsList = "windows:list";
    public const string FilesList = "files:list";
    public const string PathPick = "path:pick";
    public const string Approval = "agent:approval";
    public const string ExploreStart = "explore:start";
    public const string ExploreAct = "explore:act";
    public const string ExploreEnd = "explore:end";
    public const string Pause = "task:pause";
    public const string Resume = "task:resume";
    public const string Paused = "task:paused";
    public const string Control = "task:control";
    public const string Wake = "agent:wake";
}

public sealed record RunningExecution(string ExecutionId, string TaskName, DateTimeOffset StartedAt);

/// <summary>Where the running task is: the DSL line of the current command out of the task's lines.</summary>
public sealed record ExecutionProgress(string ExecutionId, string TaskName, DateTimeOffset StartedAt, int Line, int TotalLines, string Command, bool IsPaused, string? PauseMessage = null);

public sealed record FinishedExecution(string ExecutionId, string TaskName, DateTimeOffset StartedAt, TimeSpan Duration, ExecutionStatus Status, string? Error);

/// <summary>
/// Runs tasks sent by the server, one at a time (desktop automation cannot share the screen),
/// streams their logs and reports the result.
/// </summary>
public sealed class ExecutionHost(ExecutionEngine engine, AgentActivityLog activity, ILogger<ExecutionHost> logger)
{
    private const int MaxRecent = 20;
    private readonly object _gate = new();
    private readonly List<FinishedExecution> _recent = [];
    private CancellationTokenSource? _cancellation;
    private Task _running = Task.CompletedTask;
    private TaskExecutionContext? _context;
    private volatile ExecutionProgress? _progress;
    /// <summary>Why the running execution was stopped from outside (e.g. the connection was lost).</summary>
    private string? _stopReason;

    /// <summary>The agent's name, for <c>$System.AgentName$</c> (set by the connection).</summary>
    public string? AgentName { get; set; }

    /// <summary>Raised (on a background thread) when <see cref="Current"/> or <see cref="Recent"/> changes.</summary>
    public event Action? Changed;

    public RunningExecution? Current { get; private set; }

    /// <summary>Updated before every command; cheap to poll (a UI refreshes it on a timer).</summary>
    public ExecutionProgress? Progress => _progress;

    public IReadOnlyList<FinishedExecution> Recent
    {
        get
        {
            lock (_gate) return [.. _recent];
        }
    }

    /// <summary>Starts the execution in the background; false when busy or the payload is invalid.</summary>
    public bool TryStart(JsonElement payload, IAgentChannel channel)
    {
        ExecutionRequest request;
        try
        {
            request = ExecutionRequest.Parse(payload);
        }
        catch (Exception exception) when (exception is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            logger.LogWarning(exception, "Rejected an invalid task:execute payload");
            return false;
        }

        lock (_gate)
        {
            if (Current is not null) return false;
            Current = new RunningExecution(request.ExecutionId, request.TaskName, DateTimeOffset.Now);
            _cancellation = new CancellationTokenSource();
            _stopReason = null;
            var token = _cancellation.Token;
            _running = Task.Run(() => RunAsync(request, channel, token));
        }
        Changed?.Invoke();
        return true;
    }

    public bool Cancel(string executionId)
    {
        lock (_gate)
        {
            if (Current?.ExecutionId != executionId) return false;
            _cancellation?.Cancel();
            return true;
        }
    }

    /// <summary>
    /// <c>task:debug</c> from the IDE (through the server): <c>{ executionId, action?, breakpoints? }</c>
    /// with action continue, stepOver, stepInto, stepOut or pause. False when the execution is not
    /// being debugged here or the action does not fit its state.
    /// </summary>
    public bool Debug(JsonElement payload)
    {
        ExecutionDebugger? debugger;
        lock (_gate) debugger = Current?.ExecutionId == payload.GetProperty("executionId").GetString() ? _context?.Debugger : null;
        if (debugger is null) return false;

        if (payload.TryGetProperty("breakpoints", out var breakpoints) && breakpoints.ValueKind == JsonValueKind.Array)
        {
            debugger.SetBreakpoints(breakpoints.EnumerateArray().Select(id => id.GetString()).OfType<string>());
        }
        if (!payload.TryGetProperty("action", out var action) || action.GetString() is not { } name) return true;
        return Enum.TryParse<DebugAction>(name, ignoreCase: true, out var parsed) && debugger.Apply(parsed);
    }

    /// <summary>
    /// <c>task:debug</c> with <c>run: { commands }</c>: runs those commands in the stopped run (the
    /// editor's "Run this block now") and answers whether they went through.
    /// </summary>
    public async Task<ImmediateRunResult> RunWhilePausedAsync(JsonElement payload)
    {
        ExecutionDebugger? debugger;
        lock (_gate) debugger = Current?.ExecutionId == payload.GetProperty("executionId").GetString() ? _context?.Debugger : null;
        if (debugger is null) return new ImmediateRunResult(false, "The run is not being debugged on this agent", 0);
        IReadOnlyList<CommandNode> commands;
        try
        {
            commands = CommandTree.Parse(payload.GetProperty("run").GetProperty("commands").GetRawText());
        }
        catch (JsonException exception)
        {
            return new ImmediateRunResult(false, $"The commands cannot be read: {exception.Message}", 0);
        }
        return await debugger.RunWhilePausedAsync(commands);
    }

    /// <summary>Pauses before the next command (the progress window on the agent). The log records it.</summary>
    public bool Pause() => SetPaused(null, true, "by the user on the agent");

    public bool Resume() => SetPaused(null, false, "by the user on the agent");

    /// <summary>
    /// <c>task:pause</c> / <c>task:resume</c> from the server: <c>{ executionId, by?, message? }</c>
    /// (a user in the web app, or another task's pausetask/resumetask). False when it does not run here
    /// or nothing changed.
    /// </summary>
    public bool SetPausedFromServer(JsonElement payload, bool paused)
    {
        var executionId = payload.TryGetProperty("executionId", out var id) ? id.GetString() : null;
        if (executionId is null) return false;
        var by = payload.TryGetProperty("by", out var who) && who.ValueKind == JsonValueKind.String ? who.GetString() : null;
        var message = payload.TryGetProperty("message", out var text) && text.ValueKind == JsonValueKind.String ? text.GetString() : null;
        return SetPaused(executionId, paused, by is null ? "from the server" : $"by {by}", message);
    }

    private bool SetPaused(string? executionId, bool paused, string by, string? message = null)
    {
        TaskExecutionContext? context;
        lock (_gate) context = executionId is null || Current?.ExecutionId == executionId ? _context : null;
        if (context is null) return false;
        // Resume on the agent also continues a run the debugger stopped (e.g. the IDE was closed).
        if (!paused && executionId is null && context.Debugger is { IsPaused: true } debugger && debugger.Apply(DebugAction.Continue))
        {
            context.Log(ExecutionLogLevel.Warning, "Debugger continued by the user on the agent");
            return true;
        }
        // A debug run is paused and resumed in the IDE.
        if (executionId is not null && context.Debugger is not null) return false;
        var changed = paused ? context.Control.Pause(message) : context.Control.Resume();
        if (!changed) return false;
        context.Log(ExecutionLogLevel.Warning, $"{(paused ? "Paused" : "Resumed")} {by}{(message is null ? string.Empty : $": {message}")}");
        return true;
    }

    /// <summary>
    /// Every pause and resume (pausetask, the progress window, the web app) shows in the progress
    /// window and goes to the server, in order, so the web app knows the run waits.
    /// </summary>
    private void WatchPauses(ExecutionControl control, string executionId, IAgentChannel channel)
    {
        var reports = Task.CompletedTask;
        var gate = new object();
        control.Changed += (paused, message) =>
        {
            if (_progress is { } progress && progress.ExecutionId == executionId) _progress = progress with { IsPaused = paused, PauseMessage = paused ? message : null };
            Changed?.Invoke();
            lock (gate)
            {
                reports = reports.ContinueWith(
                    _ => channel.EmitAsync(AgentEvents.Paused, new { executionId, paused, message }, CancellationToken.None),
                    TaskScheduler.Default).Unwrap();
            }
        };
    }

    /// <summary>Stops whatever runs (connection lost, agent exiting) and waits for it to wind down.</summary>
    public async Task CancelAllAsync(string reason)
    {
        Task running;
        lock (_gate)
        {
            if (Current is null) return;
            activity.Add(ExecutionLogLevel.Warning, $"Stopping '{Current.TaskName}': {reason}");
            _stopReason = reason;
            _cancellation?.Cancel();
            running = _running;
        }
        await running;
    }

    private async Task RunAsync(ExecutionRequest request, IAgentChannel channel, CancellationToken cancellationToken)
    {
        var started = DateTimeOffset.Now;
        ExecutionResult result;
        activity.Add(ExecutionLogLevel.Info, $"Running '{request.TaskName}' (execution {request.ExecutionId})");
        await channel.EmitAsync(AgentEvents.Status, new { executionId = request.ExecutionId, status = "Running" }, CancellationToken.None);

        var sink = new StreamingLogSink(channel, request.ExecutionId, activity);
        var performance = new StreamingPerformanceSink(channel, request.ExecutionId);
        var healings = new HealingReporter(channel, request.ExecutionId);
        var elementHealth = new ElementHealthReporter(channel, request.ExecutionId);
        var debugStates = new DebugStateReporter(channel, request.ExecutionId);
        try
        {
            // The called tasks plus the task itself, so it may call itself recursively.
            ExecutionScopeTaskResolver.Use(request.Tasks.Append(new ResolvedTask(request.TaskName, request.Commands)));
            ExecutionScope.ExecutionId = request.ExecutionId;
            var totalLines = Math.Max(1, CommandDescriber.CountLines(request.Commands));
            _progress = new ExecutionProgress(request.ExecutionId, request.TaskName, started, 0, totalLines, "Starting…", false);
            var context = new TaskExecutionContext(sink, request.Inputs)
            {
                CommandStarting = command =>
                {
                    if (_progress is { } progress) _progress = progress with { Line = command.Line ?? progress.Line, Command = CommandDescriber.Describe(command) };
                },
                Debugger = request.Debug is { } debug ? CreateDebugger(debug, debugStates) : null,
                Performance = performance,
                Healing = request.Healing,
                HealingSink = healings,
                ElementHealth = elementHealth,
                TaskName = request.TaskName,
                ExecutionId = request.ExecutionId,
                AgentName = AgentName ?? Environment.MachineName,
                ImplicitErrorVariable = request.ImplicitErrorVariable,
                Pictures = request.Pictures,
                Globals = GlobalValues.Build(request.Globals, warning => sink.Write(new ExecutionLogEntry(DateTimeOffset.Now, ExecutionLogLevel.Warning, warning, null, null))),
            };
            if (context.Debugger is { } debugger) debugger.Runner = async (commands, token) => await engine.ExecuteBlockAsync(commands, context, token);
            if (request.Debug is not null) activity.Add(ExecutionLogLevel.Info, $"Debugging '{request.TaskName}': the IDE controls the run");
            WatchPauses(context.Control, request.ExecutionId, channel);
            lock (_gate) _context = context;
            result = await engine.RunAsync(request.Commands, context, cancellationToken);
        }
        catch (Exception exception)
        {
            // The engine reports task errors itself; this is a bug or an unexpected host failure.
            logger.LogError(exception, "Execution {ExecutionId} crashed", request.ExecutionId);
            result = new ExecutionResult(ExecutionStatus.Failed, new Dictionary<string, object?>(), new ExecutionError($"Agent error: {exception.Message}", null, null, DateTimeOffset.Now));
        }

        await sink.CompleteAsync();
        await performance.CompleteAsync();
        await healings.CompleteAsync();
        await elementHealth.CompleteAsync();
        await debugStates.CompleteAsync();
        var error = result.Error;
        var reported = await channel.EmitAsync(AgentEvents.Complete, new
        {
            executionId = request.ExecutionId,
            status = result.Status.ToString(),
            outputs = result.Status == ExecutionStatus.Completed ? JsonValues.ToJson(result.Outputs) : null,
            error = error is null
                ? null
                : new
                {
                    message = error.Message,
                    line = error.CommandLine,
                    commandType = error.CommandType,
                    type = error.Type.ToString(),
                    // Older servers ignore these two fields.
                    variables = error.Snapshot is null ? null : JsonValues.ToJson(error.Snapshot.Variables),
                    screenshot = error.Snapshot?.Screen is { } screen
                        ? new { contentType = "image/jpeg", width = screen.Width, height = screen.Height, data = Convert.ToBase64String(screen.Jpeg) }
                        : null,
                },
        }, CancellationToken.None);
        if (!reported) logger.LogWarning("Could not report the result of execution {ExecutionId}", request.ExecutionId);

        // Shown by the progress window and dashboard: a run stopped by the agent itself says why.
        string? stopReason;
        lock (_gate) stopReason = _stopReason;
        var shownError = result.Status == ExecutionStatus.Cancelled && stopReason is not null ? $"Stopped because {stopReason}" : error?.Message;
        var finished = new FinishedExecution(request.ExecutionId, request.TaskName, started, DateTimeOffset.Now - started, result.Status, shownError);
        activity.Add(
            result.Status == ExecutionStatus.Completed ? ExecutionLogLevel.Info : ExecutionLogLevel.Warning,
            $"'{request.TaskName}' {result.Status.ToString().ToLowerInvariant()}{(error is null ? string.Empty : $": {error.Message}")}");
        lock (_gate)
        {
            _recent.Insert(0, finished);
            if (_recent.Count > MaxRecent) _recent.RemoveAt(_recent.Count - 1);
            Current = null;
            _context = null;
            _progress = null;
            _stopReason = null;
            _cancellation?.Dispose();
            _cancellation = null;
        }
        Changed?.Invoke();
    }

    /// <summary>The debugger of a debug run; its stops and resumes go to the IDE and the progress window.</summary>
    private ExecutionDebugger CreateDebugger(DebugOptions options, DebugStateReporter states) => new(options.Breakpoints, options.PauseOnError)
    {
        Paused = pause =>
        {
            states.Paused(pause);
            if (_progress is { } progress) _progress = progress with { IsPaused = true };
            Changed?.Invoke();
        },
        Resumed = () =>
        {
            states.Resumed();
            if (_progress is { } progress) _progress = progress with { IsPaused = false };
            Changed?.Invoke();
        },
    };

    private sealed record DebugOptions(IReadOnlyList<string> Breakpoints, bool PauseOnError);

    /// <summary>The <c>task:execute</c> payload (see executeTaskPayloadSchema in @botream/shared).</summary>
    private sealed record ExecutionRequest(
        string ExecutionId,
        string TaskName,
        IReadOnlyList<CommandNode> Commands,
        IReadOnlyDictionary<string, object?> Inputs,
        IReadOnlyList<ResolvedTask> Tasks,
        DebugOptions? Debug,
        HealingOptions Healing,
        bool ImplicitErrorVariable,
        IReadOnlyList<GlobalValue> Globals,
        IReadOnlyDictionary<string, byte[]> Pictures)
    {
        public static ExecutionRequest Parse(JsonElement payload)
        {
            // Servers before enclosed references ($name$) send the open form: convert, so the engine knows one syntax.
            var syntaxVersion = payload.TryGetProperty("variableSyntax", out var syntax) && syntax.ValueKind == JsonValueKind.Number ? syntax.GetInt32() : 1;
            var enclosed = syntaxVersion >= VariableSyntax.Enclosed;
            IReadOnlyList<CommandNode> Commands(JsonElement element)
            {
                var commands = CommandTree.Parse(element.GetRawText());
                if (!enclosed) VariableSyntax.UpgradeTree(commands);
                return commands;
            }

            return new(
                payload.GetProperty("executionId").GetString() ?? throw new InvalidOperationException("executionId is missing"),
                payload.GetProperty("taskName").GetString() ?? string.Empty,
                Commands(payload.GetProperty("commands")),
                payload.TryGetProperty("inputs", out var inputs) ? JsonValues.RecordFromJson(inputs) : new Dictionary<string, object?>(),
                payload.TryGetProperty("tasks", out var tasks)
                    ? tasks.EnumerateArray().Select(task => new ResolvedTask(
                        task.GetProperty("name").GetString() ?? string.Empty,
                        Commands(task.GetProperty("commands")),
                        task.TryGetProperty("healingMode", out var mode) ? ParseMode(mode) : null)).ToList()
                    : [],
                payload.TryGetProperty("debug", out var debug) && debug.ValueKind == JsonValueKind.Object
                    ? new DebugOptions(
                        debug.TryGetProperty("breakpoints", out var ids) ? ids.EnumerateArray().Select(id => id.GetString()).OfType<string>().ToList() : [],
                        !debug.TryGetProperty("pauseOnError", out var onError) || onError.ValueKind != JsonValueKind.False)
                    : null,
                // Older servers send no healing settings: the defaults apply.
                payload.TryGetProperty("healing", out var healing) && healing.ValueKind == JsonValueKind.Object ? ParseHealing(healing) : HealingOptions.Default,
                // Servers before catch declared its error variable: their tasks read a built-in $error$.
                syntaxVersion < VariableSyntax.DeclaredErrors,
                // Servers before global values send none.
                payload.TryGetProperty("globals", out var globals) && globals.ValueKind == JsonValueKind.Array
                    ? globals.EnumerateArray().Select(global => new GlobalValue(
                        global.GetProperty("name").GetString() ?? string.Empty,
                        global.GetProperty("type").GetString() ?? "string",
                        global.GetProperty("value").GetString() ?? string.Empty)).ToList()
                    : [],
                // The pictures image commands look for: [{ id, data (base64) }].
                payload.TryGetProperty("images", out var images) && images.ValueKind == JsonValueKind.Array
                    ? images.EnumerateArray().ToDictionary(image => image.GetProperty("id").GetString() ?? string.Empty, image => Convert.FromBase64String(image.GetProperty("data").GetString() ?? string.Empty), StringComparer.OrdinalIgnoreCase)
                    : new Dictionary<string, byte[]>());
        }

        /// <summary>{ mode, threshold, protectRiskyClicks }; servers before task policies send only enabled.</summary>
        private static HealingOptions ParseHealing(JsonElement healing)
        {
            var enabled = !healing.TryGetProperty("enabled", out var on) || on.ValueKind != JsonValueKind.False;
            var mode = (healing.TryGetProperty("mode", out var named) ? ParseMode(named) : null) ?? (enabled ? HealingMode.Auto : HealingMode.Off);
            var threshold = healing.TryGetProperty("threshold", out var value) && value.ValueKind == JsonValueKind.Number
                ? Math.Clamp(value.GetDouble() / 100, 0, 1)
                : HealingOptions.Default.Threshold;
            var protect = !healing.TryGetProperty("protectRiskyClicks", out var risky) || risky.ValueKind != JsonValueKind.False;
            return new HealingOptions(mode, threshold, protect);
        }

        private static HealingMode? ParseMode(JsonElement mode) =>
            mode.ValueKind == JsonValueKind.String && Enum.TryParse<HealingMode>(mode.GetString(), ignoreCase: true, out var parsed) ? parsed : null;
    }
}

/// <summary>
/// Sends the debugger's stops and resumes (<c>task:debug:state</c>) in order, without making the
/// execution thread wait on the network.
/// </summary>
internal sealed class DebugStateReporter
{
    private readonly Channel<object> _states = Channel.CreateUnbounded<object>(new UnboundedChannelOptions { SingleReader = true });
    private readonly IAgentChannel _channel;
    private readonly string _executionId;
    private readonly Task _pump;

    public DebugStateReporter(IAgentChannel channel, string executionId)
    {
        _channel = channel;
        _executionId = executionId;
        _pump = Task.Run(PumpAsync);
    }

    public void Paused(DebugPause pause) => _states.Writer.TryWrite(new
    {
        executionId = _executionId,
        state = "Paused",
        reason = pause.Reason,
        commandId = pause.Command.Id,
        line = pause.Command.Line,
        commandType = pause.Command.Type,
        error = pause.Error,
        variables = JsonValues.ToJson(pause.Variables),
    });

    public void Resumed() => _states.Writer.TryWrite(new { executionId = _executionId, state = "Running" });

    public Task CompleteAsync()
    {
        _states.Writer.TryComplete();
        return _pump;
    }

    private async Task PumpAsync()
    {
        await foreach (var state in _states.Reader.ReadAllAsync()) await _channel.EmitAsync(AgentEvents.DebugState, state, CancellationToken.None);
    }
}

/// <summary>
/// Healed elements (<c>task:healing</c>), sent when the run ends, before its result; an element
/// healed again and again in a loop is reported once. Older servers ignore the event.
/// </summary>
internal sealed class HealingReporter(IAgentChannel channel, string executionId) : IHealingSink
{
    private const int MaxBatch = 200;
    private readonly object _gate = new();
    private readonly Dictionary<string, HealingEntry> _entries = [];

    public void Write(HealingEntry entry)
    {
        lock (_gate) _entries.TryAdd(entry.CommandId + "\n" + entry.Healed, entry);
    }

    public async Task CompleteAsync()
    {
        List<HealingEntry> entries;
        lock (_gate) entries = [.. _entries.Values];
        foreach (var batch in entries.Chunk(MaxBatch))
        {
            await channel.EmitAsync(AgentEvents.Healing, new
            {
                executionId,
                entries = batch.Select(entry => new
                {
                    commandId = entry.CommandId,
                    line = entry.Line,
                    kind = entry.Kind,
                    original = entry.Original,
                    healed = entry.Healed,
                    score = entry.Score,
                    properties = entry.Properties,
                    used = entry.Used,
                }).ToList(),
            }, CancellationToken.None);
        }
    }
}

/// <summary>
/// Selector health (<c>task:elements</c>): one entry per element command of the run, with the
/// worst way its element was found and the lowest similarity, sent when the run ends, before its
/// result. Older servers ignore the event.
/// </summary>
internal sealed class ElementHealthReporter(IAgentChannel channel, string executionId) : IElementHealthSink
{
    private const int MaxBatch = 500;
    private readonly object _gate = new();
    private readonly Dictionary<string, ElementHealthEntry> _entries = [];

    public void Write(ElementHealthEntry entry)
    {
        lock (_gate)
        {
            _entries[entry.CommandId] = _entries.TryGetValue(entry.CommandId, out var seen)
                ? seen with
                {
                    Outcome = (ElementOutcome)Math.Max((int)seen.Outcome, (int)entry.Outcome),
                    Score = seen.Score is { } a && entry.Score is { } b ? Math.Min(a, b) : seen.Score ?? entry.Score,
                    Uses = seen.Uses + entry.Uses,
                }
                : entry;
        }
    }

    public async Task CompleteAsync()
    {
        List<ElementHealthEntry> entries;
        lock (_gate) entries = [.. _entries.Values];
        foreach (var batch in entries.Chunk(MaxBatch))
        {
            await channel.EmitAsync(AgentEvents.Elements, new
            {
                executionId,
                entries = batch.Select(entry => new
                {
                    commandId = entry.CommandId,
                    line = entry.Line,
                    kind = entry.Kind,
                    outcome = entry.Outcome.ToString(),
                    score = entry.Score,
                    uses = entry.Uses,
                }).ToList(),
            }, CancellationToken.None);
        }
    }
}

/// <summary>
/// Measured loop rounds, sent in order in batches (<c>task:performance</c>); a loop of thousands
/// of rounds never waits on the network. Older servers ignore the event.
/// </summary>
internal sealed class StreamingPerformanceSink : IPerformanceSink
{
    private const int MaxBatch = 200;
    private readonly Channel<PerformanceEntry> _entries = Channel.CreateUnbounded<PerformanceEntry>(new UnboundedChannelOptions { SingleReader = true });
    private readonly IAgentChannel _channel;
    private readonly string _executionId;
    private readonly Task _pump;

    public StreamingPerformanceSink(IAgentChannel channel, string executionId)
    {
        _channel = channel;
        _executionId = executionId;
        _pump = Task.Run(PumpAsync);
    }

    public void Write(PerformanceEntry entry) => _entries.Writer.TryWrite(entry);

    public Task CompleteAsync()
    {
        _entries.Writer.TryComplete();
        return _pump;
    }

    private async Task PumpAsync()
    {
        var batch = new List<PerformanceEntry>(MaxBatch);
        while (await _entries.Reader.WaitToReadAsync())
        {
            await Task.Delay(250);
            while (batch.Count < MaxBatch && _entries.Reader.TryRead(out var entry)) batch.Add(entry);
            await _channel.EmitAsync(AgentEvents.Performance, new
            {
                executionId = _executionId,
                entries = batch.Select(entry => new
                {
                    line = entry.Line,
                    startedAt = entry.StartedAt.ToString("O"),
                    completedAt = entry.CompletedAt.ToString("O"),
                    unitCount = entry.UnitCount,
                    humanSeconds = entry.HumanSeconds,
                    businessUnit = entry.BusinessUnit,
                    succeeded = entry.Succeeded,
                }).ToList(),
            }, CancellationToken.None);
            batch.Clear();
        }
    }
}

/// <summary>
/// Buffers log entries and sends them in order, in batches, so a chatty task never waits on the
/// network. Entries are mirrored to the local activity log.
/// </summary>
internal sealed class StreamingLogSink : IExecutionLogSink
{
    private const int MaxBatch = 200;
    private readonly Channel<ExecutionLogEntry> _entries = Channel.CreateUnbounded<ExecutionLogEntry>(new UnboundedChannelOptions { SingleReader = true });
    private readonly IAgentChannel _channel;
    private readonly string _executionId;
    private readonly AgentActivityLog _activity;
    private readonly Task _pump;

    public StreamingLogSink(IAgentChannel channel, string executionId, AgentActivityLog activity)
    {
        _channel = channel;
        _executionId = executionId;
        _activity = activity;
        _pump = Task.Run(PumpAsync);
    }

    public void Write(ExecutionLogEntry entry)
    {
        _activity.Add(entry.Level, entry.Line is null ? entry.Message : $"[line {entry.Line}] {entry.Message}");
        _entries.Writer.TryWrite(entry);
    }

    /// <summary>Flushes everything written so far.</summary>
    public Task CompleteAsync()
    {
        _entries.Writer.TryComplete();
        return _pump;
    }

    private async Task PumpAsync()
    {
        var batch = new List<ExecutionLogEntry>(MaxBatch);
        while (await _entries.Reader.WaitToReadAsync())
        {
            // Give quick successive entries a moment to join the batch.
            await Task.Delay(100);
            while (batch.Count < MaxBatch && _entries.Reader.TryRead(out var entry)) batch.Add(entry);
            await _channel.EmitAsync(AgentEvents.Log, new
            {
                executionId = _executionId,
                entries = batch.Select(entry => new
                {
                    timestamp = entry.Timestamp.ToString("O"),
                    level = entry.Level.ToString(),
                    message = entry.Message.Length > 10_000 ? entry.Message[..10_000] : entry.Message,
                    line = entry.Line,
                    commandType = entry.CommandType,
                }).ToList(),
            }, CancellationToken.None);
            batch.Clear();
        }
    }
}
