using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>
/// stoptask/pausetask/resumetask --name through the server connection (<c>task:control</c> with an
/// acknowledgement): the server finds the other task's runs on every agent and tells them.
/// </summary>
public sealed class ServerTaskControlClient(IServiceProvider services) : ITaskControlClient
{
    public async Task<int> ControlAsync(TaskControlAction action, string task, string? message, CancellationToken cancellationToken)
    {
        var executionId = ExecutionScope.ExecutionId ?? throw new InvalidOperationException("Other tasks can only be controlled while the agent runs a task from the server");
        var connection = services.GetRequiredService<AgentConnection>();
        var reply = await connection.RequestAsync(
            AgentEvents.Control,
            new { executionId, action = action.ToString().ToLowerInvariant(), task, message },
            cancellationToken) ?? throw new InvalidOperationException("The server did not answer (it may be an older version)");
        if (reply.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True)
        {
            return reply.TryGetProperty("count", out var count) && count.ValueKind == JsonValueKind.Number ? count.GetInt32() : 0;
        }
        throw new InvalidOperationException(reply.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "The request failed" : "The request failed");
    }
}
