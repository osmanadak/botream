namespace Task1.Agent.Core.Models;

/// <summary>Log levels of the DSL <c>log</c> command and execution logs.</summary>
public enum ExecutionLogLevel
{
    Debug,
    Info,
    Warning,
    Error,
}

public enum ExecutionStatus
{
    Completed,
    Failed,
    Cancelled,
}

/// <summary>A log line produced while a task runs (streamed to the server in later phases).</summary>
public sealed record ExecutionLogEntry(
    DateTimeOffset Timestamp,
    ExecutionLogLevel Level,
    string Message,
    int? Line = null,
    string? CommandType = null);

/// <summary>Details of the error that stopped a task or was handled by <c>catch</c> (<c>$error$</c>).</summary>
public sealed record ExecutionError(string Message, int? CommandLine, string? CommandType, DateTimeOffset Timestamp);

public sealed record ExecutionResult(
    ExecutionStatus Status,
    IReadOnlyDictionary<string, object?> Outputs,
    ExecutionError? Error);
