using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting.Triggers;

/// <summary>Trigger events over the server connection (<c>trigger:fire</c>, <c>trigger:credential</c>, <c>trigger:problem</c>).</summary>
public sealed class ServerTriggerServer(IServiceProvider services) : ITriggerServer
{
    public const string FireEvent = "trigger:fire";
    public const string CredentialEvent = "trigger:credential";
    public const string ProblemEvent = "trigger:problem";
    public const string SyncEvent = "triggers:sync";

    private AgentConnection Connection => services.GetRequiredService<AgentConnection>();

    public async Task<TriggerFireReply?> FireAsync(int triggerId, string eventId, Dictionary<string, object?> data, CancellationToken cancellationToken)
    {
        var reply = await Connection.RequestAsync(FireEvent, new { triggerId, eventId, data = JsonValues.ToJson(data) }, cancellationToken);
        if (reply is not { } answer) return null;
        string? Text(string name) => answer.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        return new TriggerFireReply(answer.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True, Text("status"), Text("executionId"), Text("reason"));
    }

    public async Task<CredentialSecret> MailCredentialAsync(int triggerId, CancellationToken cancellationToken)
    {
        var reply = await Connection.RequestAsync(CredentialEvent, new { triggerId }, cancellationToken)
            ?? throw new InvalidOperationException("The server did not answer the credential request");
        if (reply.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True)
        {
            return new CredentialSecret(reply.GetProperty("username").GetString() ?? string.Empty, reply.GetProperty("password").GetString() ?? string.Empty);
        }
        throw new InvalidOperationException(reply.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "The credential could not be read" : "The credential could not be read");
    }

    public async Task ReportProblemAsync(int triggerId, string? message, CancellationToken cancellationToken) =>
        await Connection.RequestAsync(ProblemEvent, new { triggerId, message }, cancellationToken);
}
