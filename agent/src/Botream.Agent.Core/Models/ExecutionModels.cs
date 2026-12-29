namespace Botream.Agent.Core.Models;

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

/// <summary>A JPEG of the screen, scaled down for storage (image pixels).</summary>
public sealed record ScreenPicture(byte[] Jpeg, int Width, int Height);

/// <summary>
/// What the task looked like when it failed: its variables (secrets masked, long values cut) and
/// the screen at that moment, for the execution page ("why did it fail?").
/// </summary>
public sealed record FailureSnapshot(IReadOnlyDictionary<string, object?> Variables, ScreenPicture? Screen);

/// <summary>
/// What kind of error stopped the work: a <see cref="Business"/> error is a rule of the process
/// (bad data, missing approval; raised with <c>throw</c>) and is never retried; a <see cref="System"/>
/// error is the application, the network or the machine failing, which a retry may cure.
/// </summary>
public enum ErrorType
{
    System,
    Business,
}

/// <summary>Details of the error that stopped a task or was handled by <c>catch</c> (<c>$error$</c>).</summary>
public sealed record ExecutionError(string Message, int? CommandLine, string? CommandType, DateTimeOffset Timestamp, FailureSnapshot? Snapshot = null, ErrorType Type = ErrorType.System);

public sealed record ExecutionResult(
    ExecutionStatus Status,
    IReadOnlyDictionary<string, object?> Outputs,
    ExecutionError? Error);
