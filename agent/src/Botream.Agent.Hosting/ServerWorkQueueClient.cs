using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>
/// Work queues through the server connection (<c>queue:request</c> with an acknowledgement): the
/// server checks that this agent runs the execution and keeps the items. Refusals (no such queue,
/// item not taken by this run) come back as <see cref="InvalidOperationException"/>.
/// </summary>
public sealed class ServerWorkQueueClient(IServiceProvider services) : IWorkQueueClient
{
    public const string RequestEvent = "queue:request";

    public async Task<(string Id, bool Added)> AddAsync(string queue, object? data, string? reference, int priority, DateTimeOffset? due, CancellationToken cancellationToken)
    {
        // ISO 8601 with the offset; older servers drop the unknown dueAt.
        var dueAt = due?.ToString("yyyy-MM-dd'T'HH:mm:ss.fffzzz", CultureInfo.InvariantCulture);
        var reply = await RequestAsync(new { action = "add", executionId = ExecutionId(), queue, item = new { data = JsonValues.ToJson(data), reference, priority, dueAt } }, cancellationToken);
        return (reply.GetProperty("id").GetString() ?? string.Empty, reply.TryGetProperty("added", out var added) && added.ValueKind == JsonValueKind.True);
    }

    public async Task<WorkItem?> NextAsync(string queue, CancellationToken cancellationToken)
    {
        var reply = await RequestAsync(new { action = "next", executionId = ExecutionId(), queue }, cancellationToken);
        if (!reply.TryGetProperty("item", out var item) || item.ValueKind != JsonValueKind.Object) return null;
        return new WorkItem(
            item.GetProperty("id").GetString() ?? string.Empty,
            item.TryGetProperty("reference", out var reference) && reference.ValueKind == JsonValueKind.String ? reference.GetString() : null,
            item.TryGetProperty("data", out var data) ? JsonValues.FromJson(data) : null,
            item.TryGetProperty("attempt", out var attempt) && attempt.ValueKind == JsonValueKind.Number ? attempt.GetInt32() : 1,
            item.TryGetProperty("priority", out var priority) && priority.ValueKind == JsonValueKind.Number ? priority.GetInt32() : 0,
            item.TryGetProperty("status", out var status) ? status.GetString() ?? "InProgress" : "InProgress",
            item.TryGetProperty("dueAt", out var dueAt) && dueAt.ValueKind == JsonValueKind.String && DateTimeOffset.TryParse(dueAt.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var due)
                ? due.LocalDateTime
                : null);
    }

    public Task CompleteAsync(string itemId, object? result, CancellationToken cancellationToken) =>
        RequestAsync(new { action = "complete", executionId = ExecutionId(), itemId, result = JsonValues.ToJson(result) }, cancellationToken);

    public async Task<bool> FailAsync(string itemId, string reason, bool allowRetry, CancellationToken cancellationToken)
    {
        var reply = await RequestAsync(new { action = "fail", executionId = ExecutionId(), itemId, reason, retry = allowRetry }, cancellationToken);
        return reply.TryGetProperty("retried", out var retried) && retried.ValueKind == JsonValueKind.True;
    }

    public async Task<int> CountAsync(string queue, string? status, CancellationToken cancellationToken)
    {
        var reply = await RequestAsync(new { action = "count", executionId = ExecutionId(), queue, status }, cancellationToken);
        return reply.GetProperty("count").GetInt32();
    }

    private static string ExecutionId() =>
        ExecutionScope.ExecutionId ?? throw new InvalidOperationException("Work queues can only be used while the agent runs a task from the server");

    private async Task<JsonElement> RequestAsync(object payload, CancellationToken cancellationToken)
    {
        var connection = services.GetRequiredService<AgentConnection>();
        var reply = await connection.RequestAsync(RequestEvent, payload, cancellationToken)
            ?? throw new InvalidOperationException("The queue operation got no answer from the server");
        if (reply.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True) return reply;
        throw new InvalidOperationException(reply.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "The queue operation failed" : "The queue operation failed");
    }
}
