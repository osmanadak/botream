using Task1.Agent.Core.Models;

namespace Task1.Agent.Core.Interfaces;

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
