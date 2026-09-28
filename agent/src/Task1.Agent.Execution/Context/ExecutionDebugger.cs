using System.Collections;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Execution.Variables;

namespace Task1.Agent.Execution.Context;

/// <summary>What the user asks a paused (or running) debug session to do.</summary>
public enum DebugAction
{
    /// <summary>Run until the next breakpoint (or error).</summary>
    Continue,

    /// <summary>Stop at the next command on the same level or above (a block runs as one step).</summary>
    StepOver,

    /// <summary>Stop at the very next command, entering blocks.</summary>
    StepInto,

    /// <summary>Stop at the next command after the current block.</summary>
    StepOut,

    /// <summary>Stop before the next command (while running).</summary>
    Pause,
}

/// <summary>Why the run stopped: <c>breakpoint</c>, <c>step</c>, <c>pause</c> or <c>error</c>.</summary>
public sealed record DebugPause(string Reason, CommandNode Command, string? Error, IReadOnlyDictionary<string, object?> Variables);

/// <summary>
/// Debugging of one run (the main task; tasks called through runtask run as one step). The engine
/// asks it before every command whether to stop; while stopped the execution thread waits for
/// <see cref="Apply"/>. <see cref="Paused"/> / <see cref="Resumed"/> report the state to the IDE.
/// </summary>
public sealed class ExecutionDebugger(IEnumerable<string> breakpoints, bool pauseOnError)
{
    /// <summary>Limits of the variable snapshot sent to the IDE.</summary>
    private const int MaxText = 2_000;
    private const int MaxItems = 200;
    private const int MaxDepth = 6;

    private readonly object _gate = new();
    private HashSet<string> _breakpoints = new(breakpoints, StringComparer.Ordinal);
    private DebugAction _mode = DebugAction.Continue;
    /// <summary>Block depth of the command the last step started from.</summary>
    private int _stepDepth;
    private bool _pauseRequested;
    private TaskCompletionSource<DebugAction>? _resume;

    /// <summary>Raised on the execution thread when the run stops; must return quickly.</summary>
    public Action<DebugPause>? Paused { get; init; }

    /// <summary>Raised when a stopped run goes on.</summary>
    public Action? Resumed { get; init; }

    public bool IsPaused
    {
        get
        {
            lock (_gate) return _resume is not null;
        }
    }

    /// <summary>Replaces the breakpoints (the user toggled one while debugging).</summary>
    public void SetBreakpoints(IEnumerable<string> ids)
    {
        lock (_gate) _breakpoints = new HashSet<string>(ids, StringComparer.Ordinal);
    }

    /// <summary>
    /// Continue/step resume a stopped run; Pause stops a running one before its next command.
    /// False when the action does not fit the state (e.g. a step while running).
    /// </summary>
    public bool Apply(DebugAction action)
    {
        lock (_gate)
        {
            if (_resume is null)
            {
                if (action != DebugAction.Pause) return false;
                _pauseRequested = true;
                return true;
            }
            if (action == DebugAction.Pause) return false;
            return _resume.TrySetResult(action);
        }
    }

    /// <summary>Called by the engine before a command runs; waits while the run is stopped there.</summary>
    internal async Task BeforeCommandAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        string? reason;
        lock (_gate)
        {
            reason = _pauseRequested ? "pause"
                : _breakpoints.Contains(command.Id) ? "breakpoint"
                : _mode == DebugAction.StepInto ? "step"
                : _mode == DebugAction.StepOver && context.BlockDepth <= _stepDepth ? "step"
                : _mode == DebugAction.StepOut && context.BlockDepth < _stepDepth ? "step"
                : null;
        }
        if (reason is not null) await StopAsync(reason, command, null, context, cancellationToken);
    }

    /// <summary>
    /// Called when a command fails. Stops there (once per error) when no catch will handle it, so
    /// the variables can be inspected before the run fails; the error goes on afterwards.
    /// </summary>
    internal async Task OnErrorAsync(DslRuntimeException exception, CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (!pauseOnError || context.CatchDepth > 0 || exception.SeenByDebugger) return;
        exception.SeenByDebugger = true;
        await StopAsync("error", command, context.Secrets.Redact(exception.Message), context, cancellationToken);
    }

    private async Task StopAsync(string reason, CommandNode command, string? error, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var resume = new TaskCompletionSource<DebugAction>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_gate)
        {
            _pauseRequested = false;
            _mode = DebugAction.Continue;
            _resume = resume;
        }
        context.Log(ExecutionLogLevel.Debug, $"Debugger stopped at line {command.Line?.ToString() ?? "?"} ({reason})");
        Paused?.Invoke(new DebugPause(reason, command, error, Snapshot(context)));

        DebugAction action;
        try
        {
            action = await resume.Task.WaitAsync(cancellationToken);
        }
        finally
        {
            lock (_gate) _resume = null;
        }
        lock (_gate)
        {
            _mode = action;
            _stepDepth = context.BlockDepth;
        }
        Resumed?.Invoke();
    }

    /// <summary>The task's variables for display: secrets masked, long text and big lists cut.</summary>
    public static Dictionary<string, object?> Snapshot(TaskExecutionContext context)
    {
        var snapshot = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, value) in context.Variables.OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase))
        {
            snapshot[name] = Shorten(context.Secrets.RedactValue(value), 0);
        }
        return snapshot;
    }

    private static object? Shorten(object? value, int depth)
    {
        switch (value)
        {
            case string text:
                return text.Length > MaxText ? text[..MaxText] + $"… ({text.Length} characters)" : text;
            case IDictionary<string, object?> record:
                if (depth >= MaxDepth) return $"{{record with {record.Count} fields}}";
                var copy = ValueConverter.NewRecord();
                foreach (var (key, item) in record.Take(MaxItems)) copy[key] = Shorten(item, depth + 1);
                if (record.Count > MaxItems) copy["…"] = $"{record.Count - MaxItems} more fields";
                return copy;
            case IList list:
                if (depth >= MaxDepth) return $"[list of {list.Count}]";
                var items = list.Cast<object?>().Take(MaxItems).Select(item => Shorten(item, depth + 1)).ToList();
                if (list.Count > MaxItems) items.Add($"… {list.Count - MaxItems} more items");
                return items;
            case null or decimal or bool or DateTime:
                return value;
            default:
                // Sessions, browser handles and other runtime objects: only their text form.
                return ValueConverter.ToText(value);
        }
    }
}
