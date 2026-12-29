using System.Runtime.InteropServices;

namespace Botream.Agent.UI.Views;

/// <summary>Window styles for layers that must never take clicks or the keyboard focus.</summary>
internal static class NativeWindows
{
    private const int GwlExStyle = -20;
    private const int WsExTransparent = 0x20;
    private const int WsExToolWindow = 0x80;
    private const int WsExNoActivate = 0x08000000;

    /// <summary>Clicks go through to the windows below; no taskbar button, never activated.</summary>
    public static void MakeClickThrough(nint handle) =>
        SetWindowLong(handle, GwlExStyle, GetWindowLong(handle, GwlExStyle) | WsExTransparent | WsExToolWindow | WsExNoActivate);

    /// <summary>
    /// Left out of screen pictures (the recording's step screenshots), still shown on the screen.
    /// Windows 10 2004 and later; older systems keep it in the pictures.
    /// </summary>
    public static void ExcludeFromCapture(nint handle) => SetWindowDisplayAffinity(handle, WdaExcludeFromCapture);

    private const uint WdaExcludeFromCapture = 0x11;

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowDisplayAffinity(nint window, uint affinity);

    /// <summary>Takes clicks but never the focus (the program being recorded keeps it).</summary>
    public static void MakeNoActivate(nint handle) =>
        SetWindowLong(handle, GwlExStyle, GetWindowLong(handle, GwlExStyle) | WsExToolWindow | WsExNoActivate);

    [StructLayout(LayoutKind.Sequential)]
    public struct Rect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(nint handle, out Rect rect);

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(nint handle, int index);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(nint handle, int index, int value);
}
