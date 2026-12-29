using Botream.Agent.Core.Models;

namespace Botream.Agent.Hosting;

public sealed record AgentActivity(DateTimeOffset Timestamp, ExecutionLogLevel Level, string Message);

/// <summary>Recent agent events and execution log lines for the local log viewer (newest last).</summary>
public sealed class AgentActivityLog
{
    private const int Capacity = 1000;
    private readonly Queue<AgentActivity> _entries = new();

    /// <summary>Raised on the writing thread; UI subscribers must marshal to their dispatcher.</summary>
    public event Action<AgentActivity>? Added;

    public IReadOnlyList<AgentActivity> Entries
    {
        get
        {
            lock (_entries) return [.. _entries];
        }
    }

    public void Add(ExecutionLogLevel level, string message)
    {
        var entry = new AgentActivity(DateTimeOffset.Now, level, message);
        lock (_entries)
        {
            _entries.Enqueue(entry);
            if (_entries.Count > Capacity) _entries.Dequeue();
        }
        Added?.Invoke(entry);
    }
}
