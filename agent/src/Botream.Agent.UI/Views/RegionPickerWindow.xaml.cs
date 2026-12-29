using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;

namespace Botream.Agent.UI.Views;

/// <summary>
/// Full-screen layer for marking an area of the screen: the user drags a rectangle, which stays
/// bright while the rest is dimmed, with its size shown next to it. A right-click cancels; Esc
/// (through a low-level keyboard hook, as the layer may not get the focus) asks first.
/// </summary>
public partial class RegionPickerWindow : Window
{
    private const int WhKeyboardLl = 13;
    private const int WmKeyDown = 0x0100;
    private const int WmSysKeyDown = 0x0104;
    private const int VkEscape = 0x1B;
    /// <summary>Smaller drags are taken as a click and ignored.</summary>
    private const double MinSize = 4;

    private readonly HookProc _keyboardProc;
    private readonly bool _point;
    private IntPtr _keyboardHook;
    private Point? _start;
    private int _finished;
    /// <summary>Closes the "Cancel the capture?" dialog; while it is shown, the layer ignores the mouse and lets Esc through.</summary>
    private CancellationTokenSource? _confirming;

    /// <param name="point">Pick one point with a click (the result is a 1 × 1 area) instead of dragging an area.</param>
    public RegionPickerWindow(bool point = false)
    {
        InitializeComponent();
        _point = point;
        if (point) InstructionText.Text = Loc.T("Botream: click the point for the mouse action");
        _keyboardProc = OnKeyboard; // kept alive while the hook exists
        MouseLeftButtonDown += OnMouseDown;
        MouseMove += OnMouseMove;
        MouseLeftButtonUp += OnMouseUp;
        MouseRightButtonDown += (_, _) =>
        {
            if (_confirming is null) Cancel("Cancelled on the agent");
        };
    }

    /// <summary>Raised once on the UI thread: the area in physical screen pixels, or null and why not.</summary>
    public event Action<ScreenRect?, string?>? Finished;

    public void Start()
    {
        Left = SystemParameters.VirtualScreenLeft;
        Top = SystemParameters.VirtualScreenTop;
        Width = SystemParameters.VirtualScreenWidth;
        Height = SystemParameters.VirtualScreenHeight;
        MaskScreen.Rect = new Rect(0, 0, Width, Height);
        MaskHole.Rect = Rect.Empty;
        Show();
        Activate();

        Banner.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        System.Windows.Controls.Canvas.SetLeft(Banner, -SystemParameters.VirtualScreenLeft + (SystemParameters.PrimaryScreenWidth - Banner.DesiredSize.Width) / 2);
        System.Windows.Controls.Canvas.SetTop(Banner, -SystemParameters.VirtualScreenTop + 16);

        var module = GetModuleHandle(Process.GetCurrentProcess().MainModule?.ModuleName);
        _keyboardHook = SetWindowsHookEx(WhKeyboardLl, _keyboardProc, module, 0);
    }

    public void Cancel(string message) => Finish(null, message);

    private void Finish(ScreenRect? area, string? message)
    {
        if (Interlocked.Exchange(ref _finished, 1) == 1) return;
        if (_keyboardHook != IntPtr.Zero) UnhookWindowsHookEx(_keyboardHook);
        _keyboardHook = IntPtr.Zero;
        if (IsMouseCaptured) ReleaseMouseCapture();
        _confirming?.Cancel();
        Close();
        Finished?.Invoke(area, message);
    }

    /// <summary>Esc: cancels once the user confirms; until then the area can still be marked.</summary>
    private async void ConfirmCancel()
    {
        if (_finished == 1 || _confirming is not null) return;
        // A drag under way is dropped: the dialog takes the mouse.
        _start = null;
        if (IsMouseCaptured) ReleaseMouseCapture();
        Selection.Visibility = SizeBox.Visibility = Visibility.Collapsed;
        MaskHole.Rect = Rect.Empty;
        var confirming = new CancellationTokenSource();
        _confirming = confirming;
        var confirmed = await Services.CaptureCancelPrompt.AskAsync(confirming.Token);
        _confirming = null;
        if (confirmed) Cancel("Cancelled on the agent");
        else if (_finished == 0) Activate();
    }

    private void OnMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (_confirming is not null) return;
        if (_point)
        {
            var clicked = PointToScreen(e.GetPosition(Surface));
            Finish(new ScreenRect((int)Math.Round(clicked.X), (int)Math.Round(clicked.Y), 1, 1), null);
            return;
        }
        _start = e.GetPosition(Surface);
        CaptureMouse();
        Update(_start.Value);
    }

    private void OnMouseMove(object sender, MouseEventArgs e)
    {
        if (_start is not null) Update(e.GetPosition(Surface));
    }

    private void OnMouseUp(object sender, MouseButtonEventArgs e)
    {
        if (_start is not { } start) return;
        _start = null;
        ReleaseMouseCapture();
        var rect = new Rect(start, e.GetPosition(Surface));
        if (rect.Width < MinSize || rect.Height < MinSize)
        {
            // A click, not a drag: start over.
            Selection.Visibility = SizeBox.Visibility = Visibility.Collapsed;
            MaskHole.Rect = Rect.Empty;
            return;
        }
        Finish(ToScreen(rect), null);
    }

    /// <summary>The drag from the start point to <paramref name="current"/>, drawn in device-independent units.</summary>
    private void Update(Point current)
    {
        var rect = new Rect(_start!.Value, current);
        MaskHole.Rect = rect;
        System.Windows.Controls.Canvas.SetLeft(Selection, rect.X);
        System.Windows.Controls.Canvas.SetTop(Selection, rect.Y);
        Selection.Width = rect.Width;
        Selection.Height = rect.Height;
        Selection.Visibility = Visibility.Visible;

        // The size in screen pixels, as the task will use it.
        var screen = ToScreen(rect);
        SizeText.Text = $"{screen.Width} × {screen.Height}";
        SizeBox.Visibility = Visibility.Visible;
        SizeBox.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        System.Windows.Controls.Canvas.SetLeft(SizeBox, rect.X);
        System.Windows.Controls.Canvas.SetTop(SizeBox, rect.Y > SizeBox.DesiredSize.Height + 8 ? rect.Y - SizeBox.DesiredSize.Height - 6 : rect.Bottom + 6);
    }

    /// <summary>Device-independent window coordinates → physical screen pixels (what screen capture uses).</summary>
    private ScreenRect ToScreen(Rect rect)
    {
        var topLeft = PointToScreen(rect.TopLeft);
        var bottomRight = PointToScreen(rect.BottomRight);
        return new ScreenRect(
            (int)Math.Round(topLeft.X),
            (int)Math.Round(topLeft.Y),
            (int)Math.Round(bottomRight.X - topLeft.X),
            (int)Math.Round(bottomRight.Y - topLeft.Y));
    }

    private IntPtr OnKeyboard(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0 && _finished == 0 && _confirming is null && message.ToInt32() is WmKeyDown or WmSysKeyDown && Marshal.ReadInt32(data) == VkEscape)
        {
            Dispatcher.BeginInvoke(ConfirmCancel);
            return 1;
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    private delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);
}
