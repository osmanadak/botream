using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>
/// The <c>ai</c> command through the server connection (<c>ai:request</c> with an acknowledgement):
/// the server checks that this agent runs the execution, calls the model with its own key and
/// answers with the result. Refusals (turned off, not set up, model errors) come back as
/// <see cref="InvalidOperationException"/>.
/// </summary>
public sealed class ServerAiClient(IServiceProvider services) : IAiClient
{
    public const string RequestEvent = "ai:request";

    public async Task<AiAnswer> AskAsync(AiRequest request, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var executionId = ExecutionScope.ExecutionId
            ?? throw new InvalidOperationException("The ai command can only be used while the agent runs a task from the server");
        var connection = services.GetRequiredService<AgentConnection>();
        var payload = new Dictionary<string, object?>
        {
            ["executionId"] = executionId,
            ["action"] = request.Action,
            ["prompt"] = request.Prompt,
            ["instructions"] = request.Instructions,
            ["fields"] = request.Fields.Count == 0 ? null : request.Fields.Select(Field).ToList(),
            ["categories"] = request.Categories.Count == 0 ? null : request.Categories,
            ["text"] = request.Text,
            ["source"] = request.Source,
            ["images"] = request.Picture is { } picture
                ? new[] { picture }.Concat(request.MorePictures).Select(image => new { contentType = image.ContentType, data = Convert.ToBase64String(image.Data) }).ToList()
                : null,
        };
        // Leave out what is not set: the server's schema has no nulls.
        foreach (var key in payload.Where(entry => entry.Value is null).Select(entry => entry.Key).ToList()) payload.Remove(key);

        var reply = await connection.RequestAsync(RequestEvent, payload, cancellationToken, timeout)
            ?? throw new InvalidOperationException($"The AI model did not answer within {timeout.TotalSeconds:0} s (or the server could not be reached); raise --timeout for long inputs");
        if (!reply.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
        {
            throw new InvalidOperationException(reply.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "The AI call failed" : "The AI call failed");
        }
        return new AiAnswer(
            reply.TryGetProperty("model", out var model) ? model.GetString() ?? string.Empty : string.Empty,
            reply.TryGetProperty("answer", out var answer) ? JsonValues.FromJson(answer) : null);
    }

    /// <summary>A field as the server takes it; only tables have columns (older servers know no "columns").</summary>
    private static Dictionary<string, object?> Field(AiField field)
    {
        var sent = new Dictionary<string, object?> { ["name"] = field.Name, ["type"] = field.Type };
        if (field.Columns is { Count: > 0 } columns) sent["columns"] = columns.Select(column => new { name = column.Name, type = column.Type }).ToList();
        return sent;
    }
}
