using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using Task1.Agent.Core.Interfaces;

namespace Task1.Agent.UI.Services;

/// <summary>
/// A red frame around a screen area, drawn by a click-through window that never takes the focus:
/// what <c>wait --type:screenchange</c> watches. The frame lies outside the area, so the pixels
/// the wait compares are not touched.
/// </summary>
public sealed class WpfScreenHighlighter : IScreenHighlighter
{
    private const int Thickness = 3;

    public IDisposable Show(ScreenArea screenArea)
    {
        var dispatcher = Application.Current.Dispatcher;
        Window? window = null;
        dispatcher.BeginInvoke(() =>
        {
            window = new Window
            {
                WindowStyle = WindowStyle.None,
                AllowsTransparency = true,
                Background = Brushes.Transparent,
                ResizeMode = ResizeMode.NoResize,
                ShowInTaskbar = false,
                ShowActivated = false,
                Topmost = true,
                IsHitTestVisible = false,
                Content = new Border
                {
                    BorderBrush = new SolidColorBrush(Color.FromRgb(0xDC, 0x26, 0x26)),
                    BorderThickness = new Thickness(Thickness),
                    Background = Brushes.Transparent,
                },
            };
            var handle = new WindowInteropHelper(window).EnsureHandle();
            // Clicks go through to what is under the frame, and it never comes to the foreground.
            SetWindowLongPtr(handle, GwlExStyle, GetWindowLongPtr(handle, GwlExStyle) | WsExTransparent | WsExNoActivate | WsExToolWindow);
            window.Show();
            // Placed in screen pixels (not WPF units), just outside the watched area.
            SetWindowPos(handle, HwndTopmost,
                screenArea.X - Thickness, screenArea.Y - Thickness, screenArea.Width + 2 * Thickness, screenArea.Height + 2 * Thickness,
                SwpNoActivate | SwpShowWindow);
        });
        return new Mark(() => dispatcher.BeginInvoke(() => window?.Close()));
    }

    private sealed class Mark(Action remove) : IDisposable
    {
        private int _removed;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _removed, 1) == 0) remove();
        }
    }

    private const int GwlExStyle = -20;
    private const nint WsExTransparent = 0x20;
    private const nint WsExToolWindow = 0x80;
    private const nint WsExNoActivate = 0x08000000;
    private static readonly nint HwndTopmost = -1;
    private const uint SwpNoActivate = 0x0010;
    private const uint SwpShowWindow = 0x0040;

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern nint GetWindowLongPtr(nint handle, int index);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    private static extern nint SetWindowLongPtr(nint handle, int index, nint value);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(nint handle, nint insertAfter, int x, int y, int width, int height, uint flags);
}
