using Botream.Agent.Core.Models;

namespace Botream.Agent.Execution.Engine;

/// <summary>
/// An error raised while running a task. The engine fills in <see cref="Line"/> and
/// <see cref="CommandType"/> so <c>$error$</c> and logs point at the failing command.
/// </summary>
public class DslRuntimeException : Exception
{
    public DslRuntimeException(string message, Exception? inner = null)
        : base(message, inner)
    {
    }

    public int? Line { get; internal set; }

    /// <summary>Business (a rule of the process, from <c>throw</c>) or System (technical, the default).</summary>
    public ErrorType Type { get; init; } = ErrorType.System;

    public string? CommandType { get; internal set; }

    /// <summary>
    /// False when trying the command again must not happen even with <c>--retry</c>: the action may
    /// already have taken effect (a mail the server may have taken) or repeating it cannot help and
    /// may harm (a refused password, which can lock the account).
    /// </summary>
    public bool Retryable { get; init; } = true;

    /// <summary>The debugger already stopped at this error (it is not shown again by outer blocks).</summary>
    internal bool SeenByDebugger { get; set; }

    /// <summary>Taken where the error happened (inside a task called by runtask), so the outer run keeps it.</summary>
    internal FailureSnapshot? Snapshot { get; set; }
}

/// <summary>A command that this agent version cannot execute yet.</summary>
public sealed class CommandNotSupportedException(string message) : DslRuntimeException(message);
