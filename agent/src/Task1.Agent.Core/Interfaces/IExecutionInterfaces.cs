using Task1.Agent.Core.Models;

namespace Task1.Agent.Core.Interfaces;

/// <summary>Receives execution log entries (console, local file, server stream...).</summary>
public interface IExecutionLogSink
{
    void Write(ExecutionLogEntry entry);
}

/// <summary>
/// Answers "is this window open?" for <c>if --type:windowexists</c>.
/// Implemented by the desktop automation layer (FlaUI) in a later phase.
/// </summary>
public interface IWindowProbe
{
    Task<bool> ExistsAsync(object window, TimeSpan timeout, CancellationToken cancellationToken);
}
