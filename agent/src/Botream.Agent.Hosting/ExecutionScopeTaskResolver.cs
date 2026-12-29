using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>
/// Resolves runtask names from the tasks the server sent with the current execution. The bundle
/// flows with the execution's async context, so concurrent executions never see each other's.
/// </summary>
public sealed class ExecutionScopeTaskResolver : ITaskResolver
{
    private static readonly AsyncLocal<InMemoryTaskResolver?> Current = new();

    /// <summary>Makes <paramref name="tasks"/> resolvable for the rest of the calling async flow.</summary>
    public static void Use(IEnumerable<ResolvedTask> tasks) => Current.Value = new InMemoryTaskResolver(tasks);

    public Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken) =>
        Current.Value?.ResolveAsync(name, cancellationToken) ?? Task.FromResult<ResolvedTask?>(null);
}
