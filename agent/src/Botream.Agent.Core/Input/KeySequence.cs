namespace Botream.Agent.Core.Input;

/// <summary>Plain text, or a special key with optional modifiers (CTRL, ALT, SHIFT, WIN).</summary>
public sealed record KeyToken(string? Text, string? Key, IReadOnlyList<string> Modifiers)
{
    public static KeyToken OfText(string text) => new(text, null, []);

    public static KeyToken OfKey(string key, IReadOnlyList<string> modifiers) => new(null, key, modifiers);
}

/// <summary>
/// Parses <c>sendkeys --keys</c> values. Same rules as @botream/shared dsl/keys.ts:
/// text is typed as-is, special keys go in brackets ([ENTER], [F2], [CTRL+C]), [[ types a literal [.
/// Key names are case-insensitive and aliases map to canonical names.
/// </summary>
public static class KeySequence
{
    public static readonly IReadOnlySet<string> Modifiers = new HashSet<string> { "CTRL", "ALT", "SHIFT", "WIN" };

    private static readonly Dictionary<string, string> Aliases = BuildAliases();

    private static Dictionary<string, string> BuildAliases()
    {
        var aliases = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["ENTER"] = "ENTER", ["RETURN"] = "ENTER", ["TAB"] = "TAB", ["ESC"] = "ESC", ["ESCAPE"] = "ESC",
            ["SPACE"] = "SPACE", ["BACKSPACE"] = "BACKSPACE", ["BKSP"] = "BACKSPACE", ["DELETE"] = "DELETE", ["DEL"] = "DELETE",
            ["INSERT"] = "INSERT", ["INS"] = "INSERT", ["HOME"] = "HOME", ["END"] = "END",
            ["PAGEUP"] = "PAGEUP", ["PGUP"] = "PAGEUP", ["PAGEDOWN"] = "PAGEDOWN", ["PGDN"] = "PAGEDOWN",
            ["UP"] = "UP", ["DOWN"] = "DOWN", ["LEFT"] = "LEFT", ["RIGHT"] = "RIGHT",
            ["CAPSLOCK"] = "CAPSLOCK", ["NUMLOCK"] = "NUMLOCK", ["SCROLLLOCK"] = "SCROLLLOCK",
            ["PRINTSCREEN"] = "PRINTSCREEN", ["PRTSC"] = "PRINTSCREEN", ["PAUSE"] = "PAUSE", ["APPS"] = "APPS", ["MENU"] = "APPS",
            ["CTRL"] = "CTRL", ["CONTROL"] = "CTRL", ["ALT"] = "ALT", ["SHIFT"] = "SHIFT", ["WIN"] = "WIN", ["WINDOWS"] = "WIN",
        };
        for (var i = 1; i <= 24; i++) aliases[$"F{i}"] = $"F{i}";
        return aliases;
    }

    public static IReadOnlyList<KeyToken> Parse(string input)
    {
        var tokens = new List<KeyToken>();
        var text = new System.Text.StringBuilder();
        void Flush()
        {
            if (text.Length == 0) return;
            tokens.Add(KeyToken.OfText(text.ToString()));
            text.Clear();
        }

        for (var i = 0; i < input.Length; i++)
        {
            if (input[i] != '[')
            {
                text.Append(input[i]);
                continue;
            }
            if (i + 1 < input.Length && input[i + 1] == '[')
            {
                text.Append('[');
                i++;
                continue;
            }
            var close = input.IndexOf(']', i + 1);
            if (close < 0) throw new FormatException($"Missing ']' after '{input[i..Math.Min(input.Length, i + 12)]}'. Use [[ to type a literal [.");
            Flush();
            tokens.Add(ParseBracket(input[(i + 1)..close]));
            i = close;
        }
        Flush();
        return tokens;
    }

    private static KeyToken ParseBracket(string content)
    {
        var parts = content.ToUpperInvariant().Split('+').Select(part => part.Trim()).ToArray();
        if (parts.Any(part => part.Length == 0)) throw new FormatException($"Invalid key combination [{content}]");

        var modifiers = new List<string>();
        foreach (var modifier in parts[..^1])
        {
            if (!Aliases.TryGetValue(modifier, out var canonical) || !Modifiers.Contains(canonical))
            {
                throw new FormatException($"'{modifier}' is not a modifier in [{content}]. Use CTRL, ALT, SHIFT or WIN.");
            }
            if (!modifiers.Contains(canonical)) modifiers.Add(canonical);
        }

        var name = parts[^1];
        var key = Aliases.TryGetValue(name, out var resolved) ? resolved
            : name.Length == 1 && char.IsAsciiLetterOrDigit(name[0]) ? name
            : throw new FormatException($"Unknown key [{content}]");
        return KeyToken.OfKey(key, modifiers);
    }
}
