namespace Botream.Agent.Execution.Context;

/// <summary>
/// Pause/resume for a run. The engine checks it before every command, so a pause takes effect
/// when the current command finishes (a running delay or wait is not interrupted). Tasks called
/// through runtask share their caller's control.
/// </summary>
public sealed class ExecutionControl
{
    private readonly object _gate = new();
    private TaskCompletionSource? _resume;
    private string? _message;

    /// <summary>Raised after every change (paused, the message), outside the lock.</summary>
    public event Action<bool, string?>? Changed;

    public bool IsPaused
    {
        get
        {
            lock (_gate) return _resume is not null;
        }
    }

    /// <summary>Why the run waits (the pausetask message); null while running or when none was given.</summary>
    public string? Message
    {
        get
        {
            lock (_gate) return _message;
        }
    }

    /// <summary>True when the state changed (it was running).</summary>
    public bool Pause(string? message = null)
    {
        lock (_gate)
        {
            if (_resume is not null) return false;
            _resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _message = string.IsNullOrWhiteSpace(message) ? null : message;
        }
        Changed?.Invoke(true, message);
        return true;
    }

    /// <summary>True when the state changed (it was paused).</summary>
    public bool Resume()
    {
        TaskCompletionSource? resume;
        lock (_gate)
        {
            resume = _resume;
            _resume = null;
            _message = null;
        }
        if (resume is null) return false;
        resume.TrySetResult();
        Changed?.Invoke(false, null);
        return true;
    }

    /// <summary>Completes immediately while running; while paused, waits for resume or cancellation.</summary>
    public Task WaitIfPausedAsync(CancellationToken cancellationToken)
    {
        Task? paused;
        lock (_gate) paused = _resume?.Task;
        return paused?.WaitAsync(cancellationToken) ?? Task.CompletedTask;
    }
}
