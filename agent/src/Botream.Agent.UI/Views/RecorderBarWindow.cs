using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using Botream.Agent.UI.Localization;

namespace Botream.Agent.UI.Views;

/// <summary>
/// The bar of a desktop recording, at the bottom of the screen: what was recorded last, how many
/// steps, and Stop. It never takes the focus away from the program being recorded.
/// </summary>
internal sealed class RecorderBarWindow : Window
{
    private static readonly Color BarRed = Color.FromRgb(0xB9, 0x1C, 0x1C);
    private readonly TextBlock _count = new() { Foreground = Brushes.White, Opacity = 0.9, FontSize = 13, Margin = new Thickness(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
    private readonly TextBlock _last = new() { Foreground = Brushes.White, Opacity = 0.95, FontSize = 13, Margin = new Thickness(8, 0, 0, 0), MaxWidth = 420, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center };

    public RecorderBarWindow()
    {
        Title = "Botream Recording";
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        Topmost = true;
        ShowInTaskbar = false;
        ShowActivated = false;
        SizeToContent = SizeToContent.WidthAndHeight;

        var dot = new Ellipse { Width = 10, Height = 10, Fill = Brushes.White, VerticalAlignment = VerticalAlignment.Center };
        dot.BeginAnimation(OpacityProperty, new DoubleAnimation(1, 0.25, TimeSpan.FromMilliseconds(600)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever });
        var title = new TextBlock { Text = Loc.T("Recording"), Foreground = Brushes.White, FontWeight = FontWeights.SemiBold, FontSize = 13, Margin = new Thickness(10, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };

        var stopText = new TextBlock { Text = Loc.T("Stop"), Foreground = new SolidColorBrush(BarRed), FontWeight = FontWeights.SemiBold, FontSize = 12 };
        var stop = new Border
        {
            Background = Brushes.White,
            CornerRadius = new CornerRadius(12),
            Padding = new Thickness(12, 4, 12, 4),
            Margin = new Thickness(12, 0, 0, 0),
            Cursor = Cursors.Hand,
            Child = stopText,
            VerticalAlignment = VerticalAlignment.Center,
        };
        stop.MouseLeftButtonUp += (_, _) => StopClicked?.Invoke();

        var row = new StackPanel { Orientation = Orientation.Horizontal };
        row.Children.Add(dot);
        row.Children.Add(title);
        row.Children.Add(_count);
        row.Children.Add(_last);
        row.Children.Add(stop);
        Content = new Border
        {
            Background = new SolidColorBrush(BarRed),
            CornerRadius = new CornerRadius(20),
            Padding = new Thickness(16, 7, 8, 7),
            Margin = new Thickness(12),
            Child = row,
            Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 16, ShadowDepth = 2, Opacity = 0.35, Color = BarRed },
        };

        SourceInitialized += (_, _) =>
        {
            var handle = new WindowInteropHelper(this).Handle;
            NativeWindows.MakeNoActivate(handle);
            NativeWindows.ExcludeFromCapture(handle);
        };
        SizeChanged += (_, _) => PlaceAtBottom();
    }

    /// <summary>Raised on the UI thread when Stop is clicked.</summary>
    public event Action? StopClicked;

    /// <summary>The bar's area on the screen in physical pixels (clicks there are not recorded).</summary>
    public System.Drawing.Rectangle ScreenBounds { get; private set; }

    public void Update(int count, string? last)
    {
        _count.Text = count switch
        {
            <= 0 => string.Empty,
            1 => "· " + Loc.T("1 step"),
            _ => "· " + Loc.T("{count} steps", ("count", count)),
        };
        if (last is not null) _last.Text = "· " + last;
    }

    private void PlaceAtBottom()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Left + (area.Width - ActualWidth) / 2;
        Top = area.Bottom - ActualHeight - 8;
        var handle = new WindowInteropHelper(this).Handle;
        if (handle != 0 && NativeWindows.GetWindowRect(handle, out var rect)) ScreenBounds = System.Drawing.Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
    }

    protected override void OnLocationChanged(EventArgs e)
    {
        base.OnLocationChanged(e);
        var handle = new WindowInteropHelper(this).Handle;
        if (handle != 0 && NativeWindows.GetWindowRect(handle, out var rect)) ScreenBounds = System.Drawing.Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
    }
}
