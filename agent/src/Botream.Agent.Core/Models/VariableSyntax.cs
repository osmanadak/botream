using System.Text.RegularExpressions;

namespace Botream.Agent.Core.Models;

/// <summary>
/// How variable references are written in command params. Current servers send enclosed
/// references (<c>$name$</c>, <c>$order.Total$</c>) and say so with <c>variableSyntax: 2</c>;
/// older servers send the open form (<c>$name</c>), which <see cref="UpgradeTree"/> converts
/// so the engine only has to know one syntax.
/// </summary>
public static partial class VariableSyntax
{
    /// <summary><c>variableSyntax</c> value of payloads with enclosed references.</summary>
    public const int Enclosed = 2;

    /// <summary>
    /// <c>variableSyntax</c> of payloads whose catch sections declare their error variable
    /// (<c>--error</c>). Older servers send less: their tasks rely on a built-in <c>$error$</c>,
    /// which the engine then still fills.
    /// </summary>
    public const int DeclaredErrors = 3;

    /// <summary>Announced in the handshake, so the server sends enclosed references.</summary>
    public const string Capability = "enclosed-variables";

    /// <summary>A reference, open or (with the closing group) already enclosed.</summary>
    [GeneratedRegex(@"\$[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*(\$)?")]
    private static partial Regex Reference();

    /// <summary><c>$name</c> → <c>$name$</c> in text written with open references; enclosed ones stay as they are.</summary>
    public static string Upgrade(string text) =>
        text.Contains('$') ? Reference().Replace(text, match => match.Groups[1].Success ? match.Value : match.Value + "$") : text;

    /// <summary>
    /// Upgrades every param of the tree in place, except source code (<c>javascript --code</c>),
    /// whose <c>$</c> belongs to the script.
    /// </summary>
    public static void UpgradeTree(IEnumerable<CommandNode> nodes)
    {
        foreach (var node in nodes)
        {
            foreach (var key in node.Params.Keys.ToList())
            {
                if (node.Type == "javascript" && key == "code") continue;
                node.Params[key] = Upgrade(node.Params[key]);
            }
            if (node.Body is { } body) UpgradeTree(body);
            if (node.Branches is { } branches) UpgradeTree(branches);
        }
    }
}
