namespace Botream.Agent.Hosting.Triggers;

/// <summary>A key combination as Windows' RegisterHotKey takes it.</summary>
public sealed record Hotkey(uint Modifiers, uint VirtualKey, string Text);

/// <summary>Reads key combinations such as <c>Ctrl+Shift+F9</c> (the rules of parseHotkey in @botream/shared).</summary>
public static class HotkeyParser
{
    public const uint Alt = 0x1;
    public const uint Control = 0x2;
    public const uint Shift = 0x4;
    public const uint Windows = 0x8;

    private static readonly Dictionary<string, uint> NamedKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        ["SPACE"] = 0x20, ["ENTER"] = 0x0D, ["TAB"] = 0x09, ["ESC"] = 0x1B, ["INSERT"] = 0x2D, ["DELETE"] = 0x2E,
        ["HOME"] = 0x24, ["END"] = 0x23, ["PAGEUP"] = 0x21, ["PAGEDOWN"] = 0x22, ["UP"] = 0x26, ["DOWN"] = 0x28,
        ["LEFT"] = 0x25, ["RIGHT"] = 0x27, ["PAUSE"] = 0x13, ["PRINTSCREEN"] = 0x2C,
    };

    /// <summary>The combination, or null with the reason.</summary>
    public static Hotkey? Parse(string text, out string? error)
    {
        error = null;
        var parts = text.Split('+', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0)
        {
            error = "No key combination";
            return null;
        }
        uint modifiers = 0;
        foreach (var part in parts[..^1])
        {
            var flag = part.ToLowerInvariant() switch
            {
                "ctrl" or "control" => Control,
                "alt" => Alt,
                "shift" => Shift,
                "win" or "windows" => Windows,
                _ => 0u,
            };
            if (flag == 0)
            {
                error = $"Unknown modifier '{part}'";
                return null;
            }
            modifiers |= flag;
        }
        var key = parts[^1].ToUpperInvariant();
        uint virtualKey;
        if (key.Length == 1 && key[0] is >= 'A' and <= 'Z' or >= '0' and <= '9') virtualKey = key[0];
        else if (key.StartsWith('F') && int.TryParse(key[1..], out var function) && function is >= 1 and <= 24) virtualKey = (uint)(0x70 + function - 1);
        else if (key.StartsWith("NUMPAD", StringComparison.Ordinal) && key.Length == 7 && char.IsDigit(key[6])) virtualKey = (uint)(0x60 + key[6] - '0');
        else if (!NamedKeys.TryGetValue(key, out virtualKey))
        {
            error = $"Unknown key '{parts[^1]}'";
            return null;
        }
        return new Hotkey(modifiers, virtualKey, string.Join('+', parts));
    }
}

/// <summary>
/// System-wide key combinations (the tray app registers them on its UI thread). Hosts without a
/// desktop (the agent run as a console program) have none, and hotkey triggers report it.
/// </summary>
public interface IHotkeyRegistry
{
    /// <summary>Calls <paramref name="pressed"/> whenever the combination is pressed; dispose to release it. Null with the reason when Windows refuses it (e.g. another program has it).</summary>
    IDisposable? Register(Hotkey hotkey, Action pressed, out string? error);
}
