using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;

namespace Task1.Agent.Execution.Commands;

/// <summary>
/// Selector health of one use of an element command: how the element was found (own locator,
/// fallback, self-healing, not at all) and how much it still looks like the element captured
/// (<see cref="ElementSimilarity.Drift"/>). A selector whose element drifts is reported before
/// it breaks. Only commands with captured object properties are measured.
/// </summary>
internal sealed class ElementCheck
{
    private readonly CommandNode _command;
    private readonly IElementHealthSink _sink;
    private readonly string _kind;
    private readonly IReadOnlyDictionary<string, string> _captured;
    private double? _score;

    private ElementCheck(CommandNode command, IElementHealthSink sink, string kind, IReadOnlyDictionary<string, string> captured)
    {
        _command = command;
        _sink = sink;
        _kind = kind;
        _captured = captured;
    }

    /// <summary>A check for this use of the command, or null when nothing is reported or nothing was captured.</summary>
    public static ElementCheck? For(CommandNode command, TaskExecutionContext context, string kind)
    {
        if (context.ElementHealth is not { } sink) return null;
        var captured = ElementSimilarity.ParseCaptured(command.Param("properties"));
        return captured.Count == 0 ? null : new ElementCheck(command, sink, kind, captured);
    }

    /// <summary>
    /// Compares the element as it is now with the captured one. False when it could not be read
    /// (not there yet, hidden, gone): measuring never fails or delays the step.
    /// </summary>
    public async Task<bool> MeasureAsync(Func<Task<IReadOnlyDictionary<string, string>?>> read)
    {
        try
        {
            if (await read() is not { } live) return false;
            var score = ElementSimilarity.Drift(_kind, _captured, live);
            _score = _score is { } lowest ? Math.Min(lowest, score) : score;
            return true;
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            return false;
        }
    }

    /// <summary>
    /// Runs the action on the element, measured before it (or after it when the element was not
    /// there yet: actions wait for it, the measurement does not).
    /// </summary>
    public static async Task AroundAsync(ElementCheck? check, Func<Task<IReadOnlyDictionary<string, string>?>> read, Func<Task> act)
    {
        var measured = check is not null && await check.MeasureAsync(read);
        await act();
        if (check is not null && !measured) await check.MeasureAsync(read);
    }

    /// <summary>Reports this use; <paramref name="score"/> overrides the measured one (the healed element's similarity).</summary>
    public void Report(ElementOutcome outcome, double? score = null) =>
        _sink.Write(new ElementHealthEntry(_command.Id, _command.Line, _kind, outcome, score ?? _score, 1));
}
