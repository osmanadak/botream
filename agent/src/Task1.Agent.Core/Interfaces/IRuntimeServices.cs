using Task1.Agent.Core.Models;

namespace Task1.Agent.Core.Interfaces;

/// <summary>A username/password pair. Never log <see cref="Password"/>.</summary>
public sealed record CredentialSecret(string Username, string Password)
{
    public override string ToString() => $"CredentialSecret {{ Username = {Username}, Password = *** }}";
}

/// <summary>
/// Resolves <c>set --type:credential --vault --credential</c> references just in time (the host
/// asks the server). Not registered means credential variables cannot be used on this agent.
/// </summary>
public interface ICredentialProvider
{
    Task<CredentialSecret> GetAsync(string vault, string credential, CancellationToken cancellationToken);
}

/// <summary>A task called by <c>runtask</c>: its JSON command tree, and its self-healing policy (null: the caller's).</summary>
public sealed record ResolvedTask(string Name, IReadOnlyList<CommandNode> Commands, HealingMode? HealingMode = null);

/// <summary>
/// Finds tasks for <c>runtask --name</c>. The host supplies the called tasks together with the
/// main task (or fetches them from the server).
/// </summary>
public interface ITaskResolver
{
    Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken);
}

/// <summary>A work item taken from a queue; <see cref="Data"/> is a DSL value (usually a record).</summary>
public sealed record WorkItem(string Id, string? Reference, object? Data, int Attempt, int Priority, string Status);

/// <summary>
/// Work queues on the server, for the <c>queue</c> command and <c>loop --type:queue</c>: items
/// are added, taken one at a time by the running execution, and completed or failed. Not
/// registered means this agent runs without a server (queues cannot be used).
/// </summary>
public interface IWorkQueueClient
{
    /// <summary>Adds an item; Added is false when one with the same reference is already open or completed.</summary>
    Task<(string Id, bool Added)> AddAsync(string queue, object? data, string? reference, int priority, CancellationToken cancellationToken);

    /// <summary>The next new item (highest priority, oldest first), now in progress for this run; null when the queue is empty.</summary>
    Task<WorkItem?> NextAsync(string queue, CancellationToken cancellationToken);

    Task CompleteAsync(string itemId, object? result, CancellationToken cancellationToken);

    /// <summary>
    /// Fails the item; true when it went back to the queue for another try. With
    /// <paramref name="allowRetry"/> false (a business error: bad data) it fails for good.
    /// </summary>
    Task<bool> FailAsync(string itemId, string reason, bool allowRetry, CancellationToken cancellationToken);

    /// <summary>Items in the queue, of one status (New, InProgress, Completed, Failed) or all.</summary>
    Task<int> CountAsync(string queue, string? status, CancellationToken cancellationToken);
}

/// <summary>Resolver over a fixed set of tasks (a run bundle, tests).</summary>
public sealed class InMemoryTaskResolver(IEnumerable<ResolvedTask> tasks) : ITaskResolver
{
    private readonly Dictionary<string, ResolvedTask> _tasks = tasks.ToDictionary(task => task.Name, StringComparer.OrdinalIgnoreCase);

    public Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken) =>
        Task.FromResult(_tasks.GetValueOrDefault(name));
}
