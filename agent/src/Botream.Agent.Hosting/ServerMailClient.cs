using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>
/// <c>mail --action:send</c> without <c>--smtp</c> through the server connection (<c>mail:send</c>
/// with an acknowledgement): the server checks that this agent runs the execution and sends the
/// message with its own mail settings.
/// </summary>
public sealed class ServerMailClient(IServiceProvider services) : IServerMail
{
    public const string SendEvent = "mail:send";

    public async Task<string> SendAsync(ServerMailMessage message, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var executionId = ExecutionScope.ExecutionId
            ?? throw new InvalidOperationException("Sending mail with the server's mail settings works only while the agent runs a task from the server; give --smtp to send directly");
        var connection = services.GetRequiredService<AgentConnection>();
        var payload = new Dictionary<string, object?>
        {
            ["executionId"] = executionId,
            ["from"] = string.IsNullOrWhiteSpace(message.From) ? null : message.From,
            ["to"] = message.To,
            ["cc"] = message.Cc.Count == 0 ? null : message.Cc,
            ["bcc"] = message.Bcc.Count == 0 ? null : message.Bcc,
            ["replyTo"] = message.ReplyTo.Count == 0 ? null : message.ReplyTo,
            ["subject"] = message.Subject,
            ["body"] = message.Body,
            ["html"] = message.Html,
            ["priority"] = message.Priority,
            ["attachments"] = message.Attachments.Count == 0 ? null : message.Attachments.Select(file => new { name = file.Name, data = Convert.ToBase64String(file.Data) }).ToList(),
        };
        // Leave out what is not set: the server's schema has no nulls.
        foreach (var key in payload.Where(entry => entry.Value is null).Select(entry => entry.Key).ToList()) payload.Remove(key);

        var reply = await connection.RequestAsync(SendEvent, payload, cancellationToken, timeout)
            ?? throw new InvalidOperationException($"The Botream server did not confirm the mail within {timeout.TotalSeconds:0} s (or could not be reached)");
        if (!reply.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
        {
            throw new InvalidOperationException(reply.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "The mail could not be sent" : "The mail could not be sent");
        }
        return reply.TryGetProperty("server", out var server) ? server.GetString() ?? "the Botream server" : "the Botream server";
    }
}