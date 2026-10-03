using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Task1.Agent.Core.Interfaces;

namespace Task1.Agent.UI.Services;

/// <summary>
/// A red frame around a screen area, drawn by four click-through strips that never take the focus:
/// what <c>wait --type:screenchange</c> watches. The frame lies just outside the area; where the
/// area reaches the edge of the screen (the whole screen, a maximized window) that side is drawn
/// inside instead, so the frame is always visible. <see cref="Show"/> returns once the frame has
/// been rendered, so a picture taken right after it already contains it.
/// </summary>
public sealed class WpfScreenHighlighter : IScreenHighlighter
{
    private const int Thickness = 3;

    public IDisposable Show(ScreenArea screenArea)
    {
        var dispatcher = Application.Current?.Dispatcher ?? Dispatcher.CurrentDispatcher;
        var strips = new List<Window>();
        var frame = FrameRectangle(screenArea);
        using var rendered = new CountdownEvent(4);
        dispatcher.BeginInvoke(() =>
        {
            // Four thin strips rather than one window: a window the size of the screen is treated as
            // full-screen by Windows and gets enlarged, which hid all but one pixel of the frame.
            foreach (var (x, y, width, height) in Strips(frame)) strips.Add(Strip(x, y, width, height, () => rendered.Signal()));
        });
        // The execution thread waits until the frame is drawn; the UI thread itself (tests) must not block.
        if (!dispatcher.CheckAccess()) rendered.Wait(TimeSpan.FromSeconds(2));
        return new Mark(() => dispatcher.BeginInvoke(() =>
        {
            foreach (var strip in strips) strip.Close();
        }));
    }

    private static Window Strip(int x, int y, int width, int height, Action onRendered)
    {
        var window = new Window
        {
            WindowStyle = WindowStyle.None,
            AllowsTransparency = true,
            Background = Red,
            ResizeMode = ResizeMode.NoResize,
            ShowInTaskbar = false,
            ShowActivated = false,
            Topmost = true,
            IsHitTestVisible = false,
            // Position and size are set in screen pixels below; WPF would re-apply any Left/Top/Width/Height given here.
        };
        window.ContentRendered += (_, _) => onRendered();
        var handle = new WindowInteropHelper(window).EnsureHandle();
        // Clicks go through to what is under the strip, and it never comes to the foreground.
        SetWindowLongPtr(handle, GwlExStyle, GetWindowLongPtr(handle, GwlExStyle) | WsExTransparent | WsExNoActivate | WsExToolWindow);
        window.Show();
        SetWindowPos(handle, HwndTopmost, x, y, width, height, SwpNoActivate | SwpShowWindow);
        return window;
    }

    // Frozen: usable from the UI thread whichever thread first touched this class.
    private static readonly Brush Red = Frozen(new SolidColorBrush(Color.FromRgb(0xDC, 0x26, 0x26)));

    private static Brush Frozen(Brush brush)
    {
        brush.Freeze();
        return brush;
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
    private const int GwlExStyle = -20;
    private const nint WsExTransparent = 0x20;
    private const nint WsExToolWindow = 0x80;
    private const nint WsExNoActivate = 0x08000000;
    private static readonly nint HwndTopmost = -1;
    private const uint SwpNoActivate = 0x0010;
    private const uint SwpShowWindow = 0x0040;

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern nint GetWindowLongPtr(nint handle, int index);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    private static extern nint SetWindowLongPtr(nint handle, int index, nint value);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(nint handle, nint insertAfter, int x, int y, int width, int height, uint flags);
}
