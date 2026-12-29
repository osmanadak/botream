using System.Globalization;
using Botream.Agent.Core.Models;

namespace Botream.Agent.Hosting;

/// <summary>
/// Short human-readable text for a command ("Browser · Navigate · https://…"), similar to the
/// block summaries in the web editor, plus DSL line counting for progress.
/// </summary>
public static class CommandDescriber
{
    private const int MaxLength = 90;

    /// <summary>Same priority as PRIMARY_PARAMS in @botream/shared (summary.ts).</summary>
    private static readonly string[] PrimaryParams =
        ["text", "message", "condition", "name", "url", "dompath", "target", "window", "path", "source", "file", "program", "query", "to", "folder", "xpath", "range", "keys"];

    private static readonly Dictionary<string, string> Titles = new(StringComparer.OrdinalIgnoreCase)
    {
        ["logtofile"] = "Log to file",
        ["messagebox"] = "Message box",
        ["runtask"] = "Run task",
        ["sendkeys"] = "Send keys",
        ["restapi"] = "REST API",
        ["ai"] = "AI",
        ["xml"] = "XML",
        ["elseif"] = "Else if",
    };

    public static string Describe(CommandNode command)
    {
        var parts = new List<string> { Title(command.Type) };
        var discriminator = command.Param("action") ?? command.Param("type");
        if (discriminator is not null && command.Type is not ("set" or "input" or "output")) parts.Add(Humanize(discriminator));
        var session = command.Param("session");
        var primary = PrimaryParams.Select(command.Param).FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));
        if (session is not null) parts.Add(session);
        if (primary is not null) parts.Add(primary);
        if (command.Type == "delay")
        {
            if (command.Param("milliseconds") is { } ms) parts.Add($"{ms} ms");
            else if (command.Param("seconds") is { } seconds) parts.Add($"{seconds} s");
        }
        var text = string.Join(" · ", parts).ReplaceLineEndings(" ");
        return text.Length > MaxLength ? text[..(MaxLength - 1)] + "…" : text;
    }

    /// <summary>
    /// DSL lines of a command tree: one per command or clause plus one per block end
    /// (endif/endloop/endtry), matching withCanonicalLineNumbers on the server.
    /// </summary>
    public static int CountLines(IReadOnlyList<CommandNode> commands)
    {
        var lines = 0;
        foreach (var command in commands)
        {
            lines++;
            if (command.Body is not null) lines += CountLines(command.Body);
            foreach (var clause in command.Branches ?? [])
            {
                lines += 1 + CountLines(clause.Body ?? []);
            }
            if (command.Type is "step" or "if" or "loop" or "try") lines++;
        }
        return lines;
    }

    private static string Title(string type) =>
        Titles.TryGetValue(type, out var title) ? title : Humanize(type);

    private static string Humanize(string value) =>
        value.Length == 0 ? value : char.ToUpper(value[0], CultureInfo.InvariantCulture) + value[1..];
}
