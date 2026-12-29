using System.Runtime.InteropServices;
using System.Text;

namespace Botream.Agent.Core.Interop;

/// <summary>
/// Brings a window to the front. Windows refuses SetForegroundWindow to background processes
/// (the agent usually is one: the user is in the browser); a synthetic Alt press lifts that
/// foreground lock, which is the documented way for automation tools.
/// </summary>
public static class Foreground
{
    private const byte VkMenu = 0x12;
    private const uint KeyEventKeyUp = 0x0002;
    private const int SwRestore = 9;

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

    /// <summary>
    /// The window a run works in, in front: restored first when it is minimized. Nothing happens
    /// when it is in front already, so actions in a row do not flicker.
    /// </summary>
    public static bool Activate(nint handle)
    {
        if (handle == 0 || !IsWindow(handle)) return false;
        if (GetForegroundWindow() == handle && !IsIconic(handle)) return true;
        if (IsIconic(handle)) ShowWindow(handle, SwRestore);
        return Bring(handle);
    }

    /// <summary>The first visible top-level window whose title and window class match, or 0.</summary>
    public static nint FindTopLevel(Func<string, string, bool> match)
    {
        nint found = 0;
        var title = new StringBuilder(512);
        var className = new StringBuilder(256);
        EnumWindows((handle, _) =>
        {
            if (!IsWindowVisible(handle)) return true;
            title.Clear();
            className.Clear();
            GetWindowText(handle, title, title.Capacity);
            GetClassName(handle, className, className.Capacity);
            if (!match(title.ToString(), className.ToString())) return true;
            found = handle;
            return false;
        }, 0);
        return found;
    }

    private delegate bool EnumWindowsProc(nint handle, nint parameter);

    [DllImport("user32.dll")]
    private static extern nint GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(nint handle);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(nint handle);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsIconic(nint handle);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindow(nint handle, int command);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(nint handle);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTop(nint handle);

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, nuint extraInfo);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc callback, nint parameter);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(nint handle, StringBuilder text, int maxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(nint handle, StringBuilder className, int maxCount);
}
