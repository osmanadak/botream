using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace Botream.Agent.UI.Views;

/// <summary>
/// Full-screen, click-through layer of a desktop recording: a dashed frame around the element
/// under the mouse and a green flash around each element a step was recorded on. Bounds arrive
/// in physical pixels; the canvas works in device-independent units.
/// </summary>
internal sealed class RecorderOverlayWindow : Window
{
    private static readonly Brush Red = Frozen(Color.FromRgb(0xDC, 0x26, 0x26));
    private static readonly Brush Green = Frozen(Color.FromRgb(0x16, 0xA3, 0x4A));

    private readonly Canvas _surface = new() { IsHitTestVisible = false };
    private readonly Rectangle _hover = new() { Stroke = Red, StrokeThickness = 2, StrokeDashArray = [4, 3], RadiusX = 3, RadiusY = 3, Fill = Frozen(Color.FromArgb(0x10, 0xDC, 0x26, 0x26)), Visibility = Visibility.Collapsed };
    private readonly Border _hoverLabel = Label(Frozen(Color.FromArgb(0xE0, 0x11, 0x18, 0x27)), "Cascadia Code, Consolas");
    private readonly Rectangle _flash = new() { Stroke = Green, StrokeThickness = 3, RadiusX = 4, RadiusY = 4, Fill = Frozen(Color.FromArgb(0x2E, 0x16, 0xA3, 0x4A)), Visibility = Visibility.Collapsed };
    private readonly Border _flashLabel = Label(Green, "Segoe UI");
    private readonly DispatcherTimer _flashTimer = new() { Interval = TimeSpan.FromMilliseconds(1100) };

    public RecorderOverlayWindow()
    {
        Title = "Botream Recording";
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        Topmost = true;
        ShowInTaskbar = false;
        ShowActivated = false;
        _surface.Children.Add(_hover);
        _surface.Children.Add(_hoverLabel);
        _surface.Children.Add(_flash);
        _surface.Children.Add(_flashLabel);
        Content = _surface;
        _flashTimer.Tick += (_, _) =>
        {
            _flashTimer.Stop();
            _flash.Visibility = _flashLabel.Visibility = Visibility.Collapsed;
        };
        SourceInitialized += (_, _) =>
        {
            var handle = new WindowInteropHelper(this).Handle;
            NativeWindows.MakeClickThrough(handle);
            NativeWindows.ExcludeFromCapture(handle);
        };
    }

    public void ShowOnScreen()
    {
        Left = SystemParameters.VirtualScreenLeft;
        Top = SystemParameters.VirtualScreenTop;
        Width = SystemParameters.VirtualScreenWidth;
        Height = SystemParameters.VirtualScreenHeight;
        Show();
    }

    public void ShowHover(System.Drawing.Rectangle bounds, string label)
    {
        if (bounds.IsEmpty)
        {
            HideHover();
            return;
        }
        Place(_hover, _hoverLabel, bounds, label, 2);
    }

    public void HideHover() => _hover.Visibility = _hoverLabel.Visibility = Visibility.Collapsed;

    public void Flash(System.Drawing.Rectangle bounds, string label)
    {
        if (bounds.IsEmpty) return;
        Place(_flash, _flashLabel, bounds, "✓ " + label, 3);
        _flashTimer.Stop();
        _flashTimer.Start();
    }

    private void Place(Rectangle frame, Border labelBox, System.Drawing.Rectangle bounds, string label, double pad)
    {
        var topLeft = PointFromScreen(new Point(bounds.Left, bounds.Top));
        var bottomRight = PointFromScreen(new Point(bounds.Right, bounds.Bottom));
        Canvas.SetLeft(frame, topLeft.X - pad);
        Canvas.SetTop(frame, topLeft.Y - pad);
        frame.Width = Math.Max(4, bottomRight.X - topLeft.X + pad * 2);
        frame.Height = Math.Max(4, bottomRight.Y - topLeft.Y + pad * 2);
        frame.Visibility = Visibility.Visible;

        ((TextBlock)labelBox.Child).Text = label;
        labelBox.Visibility = Visibility.Visible;
        labelBox.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        Canvas.SetLeft(labelBox, topLeft.X);
        Canvas.SetTop(labelBox, topLeft.Y > 30 ? topLeft.Y - labelBox.DesiredSize.Height - 5 : bottomRight.Y + 5);
    }

    private static Border Label(Brush background, string font) => new()
    {
        Background = background,
        CornerRadius = new CornerRadius(5),
        Padding = new Thickness(7, 2, 7, 2),
        Visibility = Visibility.Collapsed,
        MaxWidth = 460,
        Child = new TextBlock { Foreground = Brushes.White, FontFamily = new FontFamily(font), FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis },
    };

    private static SolidColorBrush Frozen(Color color)
    {
        var brush = new SolidColorBrush(color);
        brush.Freeze();
        return brush;
    }
}
