namespace Botream.Agent.Execution.Engine;

/// <summary>
/// <c>stoptask</c>: ends the run (or, with <see cref="WholeRun"/> false, only the current task)
/// successfully. Not an error: catch sections do not see it, finally sections still run, and the
/// run reports Completed with its outputs.
/// </summary>
public sealed class StopTaskException(string? reason, bool wholeRun) : Exception(reason ?? "Stopped by stoptask")
{
    /// <summary>The <c>--message</c>, when given.</summary>
    public string? Reason { get; } = reason;

    /// <summary>True: the tasks that called this one stop too; false: a called task returns to its caller.</summary>
    public bool WholeRun { get; } = wholeRun;
}
