using Task1.Agent.Core.Models;

namespace Task1.Agent.Core.Interfaces;

/// <summary>Receives execution log entries (console, local file, server stream...).</summary>
public interface IExecutionLogSink
{
    void Write(ExecutionLogEntry entry);
}

/// <summary>
/// Identifies top-level windows. Both parts are optional and support * and ? wildcards:
/// <see cref="Title"/> matches the window title, <see cref="Path"/> the process executable
/// (full path, or just the file name such as <c>notepad.exe</c>).
/// </summary>
public sealed record WindowQuery(string? Path, string? Title)
{
    public override string ToString() => string.Join(" ", new[] { Title is null ? null : $"title '{Title}'", Path is null ? null : $"path '{Path}'" }.Where(part => part is not null));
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
