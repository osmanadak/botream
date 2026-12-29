using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>
/// Human tasks through the server connection (<c>humantask:request</c> with an acknowledgement):
/// the server checks that this agent runs the execution, keeps the task for the Inbox and answers
/// with its state. Refusals come back as <see cref="InvalidOperationException"/>.
/// </summary>
public sealed class ServerHumanTaskClient(IServiceProvider services) : IHumanTaskClient
{
    public const string RequestEvent = "humantask:request";

    public async Task<HumanTaskState> CreateAsync(HumanTaskRequest request, CancellationToken cancellationToken)
    {
        var payload = new Dictionary<string, object?>
        {
            ["action"] = "create",
            ["executionId"] = ExecutionId(),
            ["title"] = request.Title,
            ["fields"] = request.Fields,
            ["outcomes"] = request.Outcomes,
            ["assignees"] = request.Assignees,
            ["cancelWithRun"] = request.CancelWithRun,
        };
        if (request.Description is not null) payload["description"] = request.Description;
        if (request.Required is not null) payload["required"] = request.Required;
        if (request.ReadOnly is not null) payload["readonly"] = request.ReadOnly;
        if (request.Values is not null) payload["values"] = JsonValues.ToJson(request.Values);
        if (request.TimeoutMinutes > 0) payload["timeoutMinutes"] = request.TimeoutMinutes;
        if (request.File is { } file) payload["attachment"] = new { name = file.Name, contentType = file.ContentType, data = Convert.ToBase64String(file.Data) };
        return Parse(await RequestAsync(payload, cancellationToken));
    }

    public async Task<HumanTaskState> GetAsync(int id, CancellationToken cancellationToken) =>
        Parse(await RequestAsync(new { action = "get", executionId = ExecutionId(), id }, cancellationToken));

    public async Task<HumanTaskState> CancelAsync(int id, CancellationToken cancellationToken) =>
        Parse(await RequestAsync(new { action = "cancel", executionId = ExecutionId(), id }, cancellationToken));

    /// <summary>The server's answer ({ ok, task: { id, title, status, outcome, completedBy, completedAt, fields, result } }).</summary>
    public static HumanTaskState Parse(JsonElement reply)
    {
        var task = reply.GetProperty("task");
        string? Text(string name) => task.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        var fields = task.TryGetProperty("fields", out var list) && list.ValueKind == JsonValueKind.Array
            ? list.EnumerateArray().Select(field => new HumanTaskFieldInfo(field.GetProperty("name").GetString() ?? string.Empty, field.GetProperty("type").GetString() ?? "text")).ToList()
            : [];
        Dictionary<string, object?>? values = null;
        if (task.TryGetProperty("result", out var result) && result.ValueKind == JsonValueKind.Object)
        {
            values = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in result.EnumerateObject()) values[property.Name] = JsonValues.FromJson(property.Value);
        }
        return new HumanTaskState(
            task.GetProperty("id").GetInt32(),
            Text("title") ?? string.Empty,
            Text("status") ?? "Open",
            Text("outcome"),
            Text("completedBy"),
            Text("completedAt") is { } completed && DateTimeOffset.TryParse(completed, out var at) ? at : null,
            fields,
            values);
    }

    private static string ExecutionId() =>
        ExecutionScope.ExecutionId ?? throw new InvalidOperationException("Human tasks can only be used while the agent runs a task from the server");

    private async Task<JsonElement> RequestAsync(object payload, CancellationToken cancellationToken)
    {
        var connection = services.GetRequiredService<AgentConnection>();
        var reply = await connection.RequestAsync(RequestEvent, payload, cancellationToken)
            ?? throw new InvalidOperationException("The human task request got no answer from the server (it may be an older version)");
        if (reply.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True) return reply;
        throw new InvalidOperationException(reply.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "The human task request failed" : "The human task request failed");
    }
}
