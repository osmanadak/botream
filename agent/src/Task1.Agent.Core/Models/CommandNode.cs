namespace Task1.Agent.Core.Models;

/// <summary>
/// One node of the JSON command tree sent by the server (mirrors <c>Command</c>/<c>CommandClause</c>
/// in @task1/shared). Block commands hold nested commands in <see cref="Body"/>; <c>if</c> and
/// <c>try</c> hold their <c>elseif</c>/<c>else</c>/<c>catch</c> clauses in <see cref="Branches"/>.
/// </summary>
public sealed class CommandNode
{
    public string Id { get; init; } = string.Empty;

    public string Type { get; init; } = string.Empty;

    /// <summary>Raw parameter values as written in the DSL (before interpolation).</summary>
    public Dictionary<string, string> Params { get; init; } = new(StringComparer.Ordinal);

    /// <summary>1-based line in the canonical DSL text; used in logs and <c>$error.CommandLine$</c>.</summary>
    public int? Line { get; init; }

    /// <summary>
    /// Switched off in the editor: skipped (a block with everything inside it). The server already
    /// leaves disabled commands out; this covers trees that reach the agent another way.
    /// </summary>
    public bool Disabled { get; init; }

    public List<CommandNode>? Body { get; init; }

    public List<CommandNode>? Branches { get; init; }

    /// <summary>The raw value of a parameter, or null when it is not set.</summary>
    public string? Param(string name) => Params.TryGetValue(name, out var value) ? value : null;
}
