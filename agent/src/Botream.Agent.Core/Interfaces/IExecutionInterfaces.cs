using Botream.Agent.Core.Models;

namespace Botream.Agent.Core.Interfaces;

/// <summary>Receives execution log entries (console, local file, server stream...).</summary>
public interface IExecutionLogSink
{
    void Write(ExecutionLogEntry entry);
}

/// <summary>
/// One measured round of <c>loop --measure:true</c>: when it ran, how many business units of work
/// it handled, how long a person would have needed, and whether it succeeded.
/// </summary>
public sealed record PerformanceEntry(int? Line, DateTimeOffset StartedAt, DateTimeOffset CompletedAt, int UnitCount, double HumanSeconds, string? BusinessUnit, bool Succeeded);

/// <summary>Receives measured loop rounds (the host streams them to the server's performance report).</summary>
public interface IPerformanceSink
{
    void Write(PerformanceEntry entry);
}

/// <summary>What self-healing may do in a task (the task's policy, or the system setting).</summary>
public enum HealingMode
{
    /// <summary>Elements that are not found fail the step.</summary>
    Off,

    /// <summary>The most similar element is reported as a suggestion for the editor, but the step still fails.</summary>
    Suggest,

    /// <summary>The most similar element is used (and reported).</summary>
    Auto,
}

/// <summary>
/// Self-healing settings of a run: what may happen when an element is not found, how similar
/// (0 … 1) the replacement must be, and whether clicks that cannot be undone (Delete, Send,
/// Approve…) are only suggested, never healed.
/// </summary>
public sealed record HealingOptions(HealingMode Mode, double Threshold, bool ProtectRiskyClicks = true)
{
    /// <summary>When the server sends none (older servers): on, at 90 %.</summary>
    public static HealingOptions Default { get; } = new(HealingMode.Auto, 0.9);

    public bool Enabled => Mode != HealingMode.Off;
}

/// <summary>
/// An element found for one that was not: the command, the locator that found nothing, the one
/// found, how similar the element was and its object properties. <see cref="Used"/> is false when
/// it was only suggested (the task's policy, or a click that cannot be undone).
/// </summary>
public sealed record HealingEntry(string CommandId, int? Line, string Kind, string Original, string Healed, double Score, IReadOnlyDictionary<string, string> Properties, bool Used = true);

/// <summary>How an element command found its element in a run.</summary>
public enum ElementOutcome
{
    /// <summary>By its own locator.</summary>
    Found,

    /// <summary>By a fallback locator.</summary>
    Fallback,

    /// <summary>By self-healing (the most similar element).</summary>
    Healed,

    /// <summary>Not at all: the step failed.</summary>
    Failed,
}

/// <summary>
/// The health of one element command in a run: how its element was found, and how similar the
/// element was to the captured one (0 … 1, the lowest of the run; null when it could not be
/// measured), out of how many uses. Reported once per command and run.
/// </summary>
public sealed record ElementHealthEntry(string CommandId, int? Line, string Kind, ElementOutcome Outcome, double? Score, int Uses);

/// <summary>Receives element health (the host sends it to the server's selector health report).</summary>
public interface IElementHealthSink
{
    void Write(ElementHealthEntry entry);
}

/// <summary>Receives healed elements (the host sends them to the server, the editor suggests the new locator).</summary>
public interface IHealingSink
{
    void Write(HealingEntry entry);
}

/// <summary>
/// An element that could be the one a command looks for: a locator that finds exactly it during
/// this run, and its object properties (the names of the properties table: tag, id, text… on
/// the web; controltype, automationid, name… on the desktop).
/// </summary>
public sealed record ElementCandidate(string Locator, IReadOnlyDictionary<string, string> Properties);

/// <summary>
/// Identifies top-level windows. <see cref="Title"/> and <see cref="Path"/> are patterns with * and
/// ? wildcards (title of the window; process executable as a full path or a file name such as
/// <c>notepad.exe</c>). <see cref="Handle"/> pins one specific window, as returned by
/// <c>window --action:open/attach</c>: that exact window is used, even when others match the patterns.
/// </summary>
public sealed record WindowQuery(string? Path, string? Title, long? Handle = null)
{
    public override string ToString()
    {
        var parts = string.Join(" ", new[] { Title is null ? null : $"title '{Title}'", Path is null ? null : $"path '{Path}'" }.Where(part => part is not null));
        return Handle is null ? parts : $"{(parts.Length > 0 ? parts : "window")} (handle {Handle})";
    }
}

/// <summary>Answers window conditions for <c>if --type:windowexists / windownotexists</c>.</summary>
public interface IWindowProbe
{
    /// <summary>
    /// Waits up to <paramref name="timeout"/> for a matching window to exist (or to be gone when
    /// <paramref name="shouldExist"/> is false). Returns whether that state was reached.
    /// </summary>
    Task<bool> WaitForWindowStateAsync(WindowQuery window, bool shouldExist, TimeSpan timeout, CancellationToken cancellationToken);
}
