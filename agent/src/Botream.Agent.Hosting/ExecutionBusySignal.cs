namespace Botream.Agent.Hosting;

/// <summary>
/// Tells the BotreamAgent service (another session) that a task is running, so it does not update
/// the agent in the middle of one: a machine-wide named event exists exactly while
/// <see cref="ExecutionHost.Current"/> is set. If the app dies, Windows removes the event with it.
/// </summary>
public sealed class ExecutionBusySignal(ExecutionHost host) : IDisposable
{
    public const string Name = @"Global\Task1.Agent.Busy";

    private readonly object _gate = new();
    private EventWaitHandle? _event;

    /// <summary>Whether a task runs in any session of this machine (for the service).</summary>
    public static bool IsBusy() => EventWaitHandle.TryOpenExisting(Name, out var handle) && Dispose(handle);

    public void Start()
    {
        host.Changed += Update;
        Update();
    }

    public void Dispose()
    {
        host.Changed -= Update;
        lock (_gate)
        {
            _event?.Dispose();
            _event = null;
        }
    }

    private void Update()
    {
        lock (_gate)
        {
            if (host.Current is not null && _event is null)
            {
                _event = new EventWaitHandle(false, EventResetMode.ManualReset, Name);
            }
            else if (host.Current is null && _event is not null)
            {
                _event.Dispose();
                _event = null;
            }
        }
    }

    private static bool Dispose(EventWaitHandle handle)
    {
        handle.Dispose();
        return true;
    }
}
