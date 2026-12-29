using System.Runtime.InteropServices;

namespace Botream.Agent.Automation.Desktop;

/// <summary>The modifier keys held during a key press.</summary>
public readonly record struct KeyModifiers(bool Ctrl, bool Alt, bool Shift, bool Win)
{
    /// <summary>
    /// Ctrl+Alt, as AltGr (the right Alt key) presses it: Windows types characters such as @, € or [
    /// with it on many layouts. A Ctrl+Alt shortcut types no character and stays a shortcut.
    /// </summary>
    public bool AltGr => Ctrl && Alt;
}

/// <summary>
/// Key presses as <c>sendkeys</c> text (dsl/keys.ts in @botream/shared): typed characters as they
/// are (<c>[[</c> for a literal <c>[</c>), other keys and shortcuts in brackets, e.g. <c>[ENTER]</c>,
/// <c>[SHIFT+TAB]</c>, <c>[CTRL+S]</c>.
/// </summary>
public static class KeyboardText
{
    /// <summary>Shift, Ctrl, Alt and Windows keys pressed alone type nothing.</summary>
    public static bool IsModifier(int virtualKey) => virtualKey is 0x10 or 0x11 or 0x12 or (>= 0xA0 and <= 0xA5) or 0x5B or 0x5C;

    /// <summary>The bracket name of a virtual key (ENTER, F5, A, 7), or null for keys without one.</summary>
    public static string? KeyName(int virtualKey) => virtualKey switch
    {
        0x0D => "ENTER",
        0x09 => "TAB",
        0x1B => "ESC",
        0x20 => "SPACE",
        0x08 => "BACKSPACE",
        0x2E => "DELETE",
        0x2D => "INSERT",
        0x24 => "HOME",
        0x23 => "END",
        0x21 => "PAGEUP",
        0x22 => "PAGEDOWN",
        0x26 => "UP",
        0x28 => "DOWN",
        0x25 => "LEFT",
        0x27 => "RIGHT",
        0x5D => "APPS",
        0x14 => "CAPSLOCK",
        0x90 => "NUMLOCK",
        0x91 => "SCROLLLOCK",
        0x2C => "PRINTSCREEN",
        0x13 => "PAUSE",
        >= 0x70 and <= 0x87 => $"F{virtualKey - 0x6F}",
        >= 0x30 and <= 0x39 => ((char)virtualKey).ToString(),
        >= 0x41 and <= 0x5A => ((char)virtualKey).ToString(),
        >= 0x60 and <= 0x69 => ((char)('0' + virtualKey - 0x60)).ToString(),
        _ => null,
    };

    /// <summary>
    /// What one key press adds to a <c>sendkeys</c> value, given the character the keyboard
    /// layout types for it (null when it types none). Null for modifiers alone and keys that
    /// cannot be written down.
    /// </summary>
    public static string? Text(int virtualKey, KeyModifiers modifiers, string? character)
    {
        if (IsModifier(virtualKey)) return null;
        var typing = modifiers.AltGr || (!modifiers.Ctrl && !modifiers.Alt && !modifiers.Win);
        if (typing && character is { Length: > 0 } && !character.Any(char.IsControl)) return character.Replace("[", "[[", StringComparison.Ordinal);
        var name = KeyName(virtualKey);
        if (name is null) return null;
        var parts = new List<string>(5);
        if (modifiers.Ctrl) parts.Add("CTRL");
        if (modifiers.Alt) parts.Add("ALT");
        if (modifiers.Shift) parts.Add("SHIFT");
        if (modifiers.Win) parts.Add("WIN");
        parts.Add(name);
        return $"[{string.Join('+', parts)}]";
    }

    /// <summary>
    /// The character the keyboard layout of <paramref name="window"/>'s thread types for the key,
    /// without disturbing the state of that keyboard (dead keys of the user's typing stay intact).
    /// Null when the key types nothing.
    /// </summary>
    public static string? Character(int virtualKey, int scanCode, KeyModifiers modifiers, nint window)
    {
        var state = new byte[256];
        if (modifiers.Shift) state[0x10] = 0x80;
        if (modifiers.AltGr)
        {
            state[0x11] = 0x80;
            state[0x12] = 0x80;
        }
        if ((GetKeyState(0x14) & 1) != 0) state[0x14] = 0x01; // Caps Lock on
        var layout = GetKeyboardLayout(window == 0 ? 0 : GetWindowThreadProcessId(window, out _));
        var buffer = new char[8];
        // Flag 4: do not change the keyboard state (Windows 10 1607 and later).
        var length = ToUnicodeEx((uint)virtualKey, (uint)scanCode, state, buffer, buffer.Length, 4, layout);
        return length > 0 ? new string(buffer, 0, length) : null;
    }

    [DllImport("user32.dll")]
    private static extern short GetKeyState(int virtualKey);

    [DllImport("user32.dll")]
    private static extern nint GetKeyboardLayout(uint threadId);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(nint window, out uint processId);

    // Unicode: the buffer receives UTF-16 characters (with the default ANSI marshaling it would be overrun).
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int ToUnicodeEx(uint virtualKey, uint scanCode, byte[] keyState, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 4)] char[] buffer, int bufferSize, uint flags, nint layout);
}
