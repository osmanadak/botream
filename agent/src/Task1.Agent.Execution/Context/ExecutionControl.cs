namespace Task1.Agent.Execution.Context;

/// <summary>
/// Pause/resume for a run. The engine checks it before every command, so a pause takes effect
/// when the current command finishes (a running delay or wait is not interrupted). Tasks called
/// through runtask share their caller's control.
/// </summary>
public sealed class ExecutionControl
{
    private readonly object _gate = new();
    private TaskCompletionSource? _resume;

    public bool IsPaused
    {
        get
        {
            lock (_gate) return _resume is not null;
        }
    }

    /// <summary>True when the state changed (it was running).</summary>
    public bool Pause()
    {
        lock (_gate)
        {
            if (_resume is not null) return false;
            _resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            return true;
        }
    }

    /// <summary>True when the state changed (it was paused).</summary>
    public bool Resume()
    {
        TaskCompletionSource? resume;
        lock (_gate)
        {
            resume = _resume;
            _resume = null;
        }
        resume?.TrySetResult();
        return resume is not null;
    }

    /// <summary>Completes immediately while running; while paused, waits for resume or cancellation.</summary>
    public Task WaitIfPausedAsync(CancellationToken cancellationToken)
    {
        Task? paused;
        lock (_gate) paused = _resume?.Task;
        return paused?.WaitAsync(cancellationToken) ?? Task.CompletedTask;
    }
}
