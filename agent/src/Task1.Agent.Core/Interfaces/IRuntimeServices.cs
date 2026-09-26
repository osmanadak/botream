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

/// <summary>A task called by <c>runtask</c>: its JSON command tree.</summary>
public sealed record ResolvedTask(string Name, IReadOnlyList<CommandNode> Commands);

/// <summary>
/// Finds tasks for <c>runtask --name</c>. The host supplies the called tasks together with the
/// main task (or fetches them from the server).
/// </summary>
public interface ITaskResolver
{
    Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken);
}

/// <summary>Resolver over a fixed set of tasks (a run bundle, tests).</summary>
public sealed class InMemoryTaskResolver(IEnumerable<ResolvedTask> tasks) : ITaskResolver
{
    private readonly Dictionary<string, ResolvedTask> _tasks = tasks.ToDictionary(task => task.Name, StringComparer.OrdinalIgnoreCase);

    public Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken) =>
        Task.FromResult(_tasks.GetValueOrDefault(name));
}
