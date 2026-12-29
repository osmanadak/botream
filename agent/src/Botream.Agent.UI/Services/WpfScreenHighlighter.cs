using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.UI.Services;

/// <summary>
/// A frame around a screen area: red for what <c>wait --type:screenchange</c> watches, orange for
/// the element or point an action works on (see <see cref="HighlightStyle"/>). Four thin
/// native layered windows (click-through, never activated, created on the UI thread so its
/// message loop drives them): they are created at their final position in screen pixels, so
/// nothing flashes, no DPI scaling applies and WPF never re-lays them out. The frame lies just
/// outside the area; where the area reaches the edge of the screen (the whole screen, a maximized
/// window) that side is drawn inside instead, so the frame is always visible. <see cref="Show"/>
/// returns once the strips are on screen.
/// </summary>
public sealed class WpfScreenHighlighter : IScreenHighlighter
{
    private const int Thickness = 3;
    /// <summary>One window class per style; its background brush is the frame colour (COLORREF 0x00BBGGRR).</summary>
    private static readonly Dictionary<HighlightStyle, (string Name, uint Color)> Classes = new()
    {
        [HighlightStyle.Watch] = ("Botream.ScreenFrame", 0x002626DC), // #DC2626
        [HighlightStyle.Action] = ("Botream.ActionFrame", 0x000B9EF5), // #F59E0B
    };

    public IDisposable Show(ScreenArea screenArea, HighlightStyle style = HighlightStyle.Watch)
    {
        var dispatcher = Application.Current?.Dispatcher ?? Dispatcher.CurrentDispatcher;
        var handles = new List<nint>();
        var frame = FrameRectangle(screenArea);
        using var shown = new ManualResetEventSlim(false);
        dispatcher.BeginInvoke(() =>
        {
            try
            {
                var className = EnsureClass(style);
                foreach (var (x, y, width, height) in Strips(frame)) handles.Add(CreateStrip(className, x, y, width, height));
            }
            finally
            {
                shown.Set();
            }
        });
        // The execution thread waits for the frame; the UI thread itself (tests) must not block.
        if (!dispatcher.CheckAccess()) shown.Wait(TimeSpan.FromSeconds(2));
        return new Mark(() => dispatcher.BeginInvoke(() =>
        {
            foreach (var handle in handles) DestroyWindow(handle);
        }));
    }

    private static nint CreateStrip(string className, int x, int y, int width, int height)
    {
        var handle = CreateWindowEx(
            WsExLayered | WsExTransparent | WsExTopmost | WsExNoActivate | WsExToolWindow,
            className, string.Empty, WsPopup, x, y, width, height, 0, 0, Marshal.GetHINSTANCE(typeof(WpfScreenHighlighter).Module), 0);
        if (handle == 0) throw new InvalidOperationException($"Could not create the screen frame (error {Marshal.GetLastWin32Error()})");
        SetLayeredWindowAttributes(handle, 0, 255, LwaAlpha);
        ShowWindow(handle, SwShowNoActivate);
        return handle;
    }

    private static readonly object ClassGate = new();
    private static WndProc? _procedure; // kept alive for the lifetime of the class
    private static readonly HashSet<HighlightStyle> Registered = [];

    /// <summary>The window class of a style, whose background brush is the frame colour; DefWindowProc paints it.</summary>
    private static string EnsureClass(HighlightStyle style)
    {
        var (className, color) = Classes[style];
        lock (ClassGate)
        {
            if (Registered.Contains(style)) return className;
            _procedure ??= DefWindowProc;
            var wc = new WndClassEx
            {
                cbSize = (uint)Marshal.SizeOf<WndClassEx>(),
                lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_procedure),
                hInstance = Marshal.GetHINSTANCE(typeof(WpfScreenHighlighter).Module),
                hbrBackground = CreateSolidBrush(color),
                lpszClassName = className,
            };
            if (RegisterClassEx(ref wc) == 0 && Marshal.GetLastWin32Error() != ErrorClassAlreadyExists)
            {
                throw new InvalidOperationException($"Could not register the screen frame window class (error {Marshal.GetLastWin32Error()})");
            }
            Registered.Add(style);
            return className;
        }
    }

    /// <summary>Top, bottom, left and right strips of the frame rectangle.</summary>
    internal static IEnumerable<(int X, int Y, int Width, int Height)> Strips((int X, int Y, int Width, int Height) frame)
    {
        yield return (frame.X, frame.Y, frame.Width, Thickness);
        yield return (frame.X, frame.Y + frame.Height - Thickness, frame.Width, Thickness);
        yield return (frame.X, frame.Y + Thickness, Thickness, frame.Height - 2 * Thickness);
        yield return (frame.X + frame.Width - Thickness, frame.Y + Thickness, Thickness, frame.Height - 2 * Thickness);
    }

    /// <summary>The frame around the area, pulled inside wherever it would leave the screen.</summary>
    internal static (int X, int Y, int Width, int Height) FrameRectangle(ScreenArea area)
    {
        var screenLeft = GetSystemMetrics(SmXVirtualScreen);
        var screenTop = GetSystemMetrics(SmYVirtualScreen);
        var screenRight = screenLeft + GetSystemMetrics(SmCxVirtualScreen);
        var screenBottom = screenTop + GetSystemMetrics(SmCyVirtualScreen);
        // Nothing of the screen is known (no monitor metrics): draw around the area.
        if (screenRight <= screenLeft || screenBottom <= screenTop) return (area.X - Thickness, area.Y - Thickness, area.Width + 2 * Thickness, area.Height + 2 * Thickness);
        var left = Math.Max(screenLeft, area.X - Thickness);
        var top = Math.Max(screenTop, area.Y - Thickness);
        var right = Math.Min(screenRight, area.X + area.Width + Thickness);
        var bottom = Math.Min(screenBottom, area.Y + area.Height + Thickness);
        return (left, top, Math.Max(2 * Thickness, right - left), Math.Max(2 * Thickness, bottom - top));
    }

    private sealed class Mark(Action remove) : IDisposable
    {
        private int _removed;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _removed, 1) == 0) remove();
        }
    }

    private const int SmXVirtualScreen = 76;
    private const int SmYVirtualScreen = 77;
    private const int SmCxVirtualScreen = 78;
    private const int SmCyVirtualScreen = 79;
    private const uint WsPopup = 0x80000000;
    private const uint WsExTransparent = 0x20;
    private const uint WsExToolWindow = 0x80;
    private const uint WsExTopmost = 0x8;
    private const uint WsExLayered = 0x80000;
    private const uint WsExNoActivate = 0x08000000;
    private const uint LwaAlpha = 0x2;
    private const int SwShowNoActivate = 4;
    private const int ErrorClassAlreadyExists = 1410;

    private delegate nint WndProc(nint hwnd, uint message, nint wParam, nint lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WndClassEx
    {
        public uint cbSize;
        public uint style;
        public nint lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public nint hInstance;
        public nint hIcon;
        public nint hCursor;
        public nint hbrBackground;
        [MarshalAs(UnmanagedType.LPWStr)] public string? lpszMenuName;
        [MarshalAs(UnmanagedType.LPWStr)] public string lpszClassName;
        public nint hIconSm;
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);

    [DllImport("user32.dll", EntryPoint = "RegisterClassExW", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern ushort RegisterClassEx(ref WndClassEx wc);

    [DllImport("user32.dll", EntryPoint = "DefWindowProcW")]
    private static extern nint DefWindowProc(nint hwnd, uint message, nint wParam, nint lParam);

    [DllImport("user32.dll", EntryPoint = "CreateWindowExW", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern nint CreateWindowEx(uint exStyle, string className, string windowName, uint style, int x, int y, int width, int height, nint parent, nint menu, nint instance, nint param);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetLayeredWindowAttributes(nint hwnd, uint colorKey, byte alpha, uint flags);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindow(nint hwnd, int command);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DestroyWindow(nint hwnd);

    [DllImport("gdi32.dll")]
    private static extern nint CreateSolidBrush(uint color);
}
