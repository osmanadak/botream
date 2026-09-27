using System.Runtime.InteropServices;

namespace Task1.Agent.Automation.Desktop;

/// <summary>
/// Brings a window to the front. Windows refuses SetForegroundWindow to background processes
/// (the agent usually is one: the user is in the browser); a synthetic Alt press lifts that
/// foreground lock, which is the documented way for automation tools.
/// </summary>
public static class Foreground
{
    private const byte VkMenu = 0x12;
    private const uint KeyEventKeyUp = 0x0002;

    /// <summary>The window in front right now (0 when none).</summary>
    public static nint Current() => GetForegroundWindow();

    /// <summary>True when the window is in front afterwards.</summary>
    public static bool Bring(nint handle)
    {
        if (handle == 0 || !IsWindow(handle)) return false;
        if (GetForegroundWindow() == handle) return true;
        if (SetForegroundWindow(handle) && GetForegroundWindow() == handle) return true;

        keybd_event(VkMenu, 0, 0, 0);
        keybd_event(VkMenu, 0, KeyEventKeyUp, 0);
        SetForegroundWindow(handle);
        BringWindowToTop(handle);
        return GetForegroundWindow() == handle;
    }

    [DllImport("user32.dll")]
    private static extern nint GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(nint handle);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(nint handle);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTop(nint handle);

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, nuint extraInfo);
}
