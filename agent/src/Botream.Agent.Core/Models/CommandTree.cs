using System.Text.Json;

namespace Botream.Agent.Core.Models;

/// <summary>Reads the JSON command tree produced by the server (TaskVersion.commandsJson).</summary>
public static class CommandTree
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static IReadOnlyList<CommandNode> Parse(string json) =>
        JsonSerializer.Deserialize<List<CommandNode>>(json, Options) ?? [];
}
