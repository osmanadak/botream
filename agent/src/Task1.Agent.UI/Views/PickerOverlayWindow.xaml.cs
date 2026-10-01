using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using AutomationElement = FlaUI.Core.AutomationElements.AutomationElement;
using Task1.Agent.Automation.Desktop;
using Task1.Agent.Hosting;

namespace Task1.Agent.UI.Views;

/// <summary>
/// Full-screen, click-through layer that highlights the desktop element under the mouse. A
/// low-level mouse hook swallows the click that picks (so the app never receives it); Esc or a
/// right-click cancels. UI Automation runs on a worker thread so the UI never stalls.
/// </summary>
public partial class PickerOverlayWindow : Window
{
    private const int WhMouseLl = 14;
    private const int WhKeyboardLl = 13;
    private const int WmLButtonDown = 0x0201;
    private const int WmLButtonUp = 0x0202;
    private const int WmRButtonDown = 0x0204;
    private const int WmRButtonUp = 0x0205;
    private const int WmKeyDown = 0x0100;
    private const int WmSysKeyDown = 0x0104;
    private const int VkEscape = 0x1B;
    private const int GwlExStyle = -20;
    private const int WsExTransparent = 0x20;
    private const int WsExToolWindow = 0x80;
    private const int WsExNoActivate = 0x08000000;

    private readonly HookProc _mouseProc;
    private readonly HookProc _keyboardProc;
    private IntPtr _mouseHook;
    private IntPtr _keyboardHook;
    private Thread? _worker;
    private volatile bool _running;
    private volatile bool _swallowButtonUp;
    private Point? _pickAt;
    private readonly object _pickGate = new();
    private int _finished;

    public PickerOverlayWindow()
    {
        InitializeComponent();
        // Keep the delegates alive while the hooks exist.
        _mouseProc = OnMouse;
        _keyboardProc = OnKeyboard;
        SourceInitialized += (_, _) => MakeClickThrough();
    }

    /// <summary>Raised once on the UI thread with the outcome.</summary>
    public event Action<DesktopPickResult>? Finished;

    public void Start()
    {
        Left = SystemParameters.VirtualScreenLeft;
        Top = SystemParameters.VirtualScreenTop;
        Width = SystemParameters.VirtualScreenWidth;
        Height = SystemParameters.VirtualScreenHeight;
        Show();
        Banner.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        Canvas.SetLeft(Banner, -SystemParameters.VirtualScreenLeft + (SystemParameters.PrimaryScreenWidth - Banner.DesiredSize.Width) / 2);
        Canvas.SetTop(Banner, -SystemParameters.VirtualScreenTop + 16);

        var module = GetModuleHandle(Process.GetCurrentProcess().MainModule?.ModuleName);
        _mouseHook = SetWindowsHookEx(WhMouseLl, _mouseProc, module, 0);
        _keyboardHook = SetWindowsHookEx(WhKeyboardLl, _keyboardProc, module, 0);
        _running = true;
        _worker = new Thread(InspectLoop) { IsBackground = true, Name = "Desktop picker" };
        _worker.SetApartmentState(ApartmentState.MTA);
        _worker.Start();
    }

    public void Cancel(string message) => Finish(DesktopPickResult.Cancelled(message));

    private void Finish(DesktopPickResult result)
    {
        if (Interlocked.Exchange(ref _finished, 1) == 1) return;
        _running = false;
        if (_mouseHook != IntPtr.Zero) UnhookWindowsHookEx(_mouseHook);
        if (_keyboardHook != IntPtr.Zero) UnhookWindowsHookEx(_keyboardHook);
        _mouseHook = _keyboardHook = IntPtr.Zero;
        Close();
        Finished?.Invoke(result);
    }

    // ─── Worker: follows the mouse and inspects the picked element ─────

    private void InspectLoop()
    {
        using var inspector = new DesktopElementInspector();
        AutomationElement? current = null;
        var last = new POINT { X = int.MinValue };
        while (_running)
        {
            Point? pick;
            lock (_pickGate) pick = _pickAt;
            if (pick is { } at)
            {
                var element = inspector.ElementAt((int)at.X, (int)at.Y) ?? current;
                var result = element is null
                    ? new DesktopPickResult("failed", null, "No element could be read at that point (elevated apps cannot be inspected)")
                    : ToResult(inspector.Inspect(element));
                Dispatcher.BeginInvoke(() => Finish(result));
                return;
            }

            if (GetCursorPos(out var cursor) && (cursor.X != last.X || cursor.Y != last.Y))
            {
                last = cursor;
                var element = inspector.ElementAt(cursor.X, cursor.Y);
                if (element is not null)
                {
                    current = element;
                    try
                    {
                        var (bounds, label) = DesktopElementInspector.Preview(element);
                        Dispatcher.BeginInvoke(() => ShowHighlight(bounds, label));
                    }
                    catch (COMException)
                    {
                        // The element vanished while we looked at it.
                    }
                }
            }
            Thread.Sleep(60);
        }
    }

    /// <summary>A dictionary, so the picker can add the screenshot once this layer is off the screen.</summary>
    private static DesktopPickResult ToResult(InspectedElement element) => new("captured", new Dictionary<string, object?>
    {
        ["by"] = element.By,
        ["target"] = element.Target,
        ["automationId"] = element.AutomationId,
        ["name"] = element.Name,
        ["className"] = element.ClassName,
        ["controlType"] = element.ControlType,
        ["window"] = new { title = element.Window.Title, path = element.Window.Path, processName = element.Window.ProcessName },
        ["candidates"] = element.Candidates.Select(candidate => new { by = candidate.By, target = candidate.Target, unique = candidate.Unique }).ToList(),
        ["properties"] = element.Properties.Select(property => new { name = property.Name, value = property.Value, use = property.Use }).ToList(),
    }, null)
    {
        Bounds = (ToRect(element.WindowBounds), ToRect(element.Bounds)),
    };

    private static ScreenRect ToRect(System.Drawing.Rectangle rectangle) => new(rectangle.X, rectangle.Y, rectangle.Width, rectangle.Height);

    /// <summary>Bounds arrive in physical pixels; the canvas works in device-independent units.</summary>
    private void ShowHighlight(System.Drawing.Rectangle bounds, string label)
    {
        if (_finished == 1 || bounds.IsEmpty) return;
        var topLeft = PointFromScreen(new Point(bounds.Left, bounds.Top));
        var bottomRight = PointFromScreen(new Point(bounds.Right, bounds.Bottom));
        Canvas.SetLeft(Highlight, topLeft.X - 2);
        Canvas.SetTop(Highlight, topLeft.Y - 2);
        Highlight.Width = Math.Max(4, bottomRight.X - topLeft.X + 4);
        Highlight.Height = Math.Max(4, bottomRight.Y - topLeft.Y + 4);
        Highlight.Visibility = Visibility.Visible;

        LabelText.Text = label;
        LabelBox.Visibility = Visibility.Visible;
        LabelBox.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        Canvas.SetLeft(LabelBox, topLeft.X);
        Canvas.SetTop(LabelBox, topLeft.Y > 34 ? topLeft.Y - LabelBox.DesiredSize.Height - 6 : bottomRight.Y + 6);
    }

    // ─── Hooks (run on the UI thread; must return quickly) ─────────────

    private IntPtr OnMouse(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0 && _running)
        {
            var kind = message.ToInt32();
            if (kind == WmLButtonDown)
            {
                var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(data);
                lock (_pickGate) _pickAt ??= new Point(info.pt.X, info.pt.Y);
                _swallowButtonUp = true;
                return 1;
            }
            if (kind == WmLButtonUp && _swallowButtonUp) return 1;
            if (kind is WmRButtonDown or WmRButtonUp)
            {
                if (kind == WmRButtonDown) Dispatcher.BeginInvoke(() => Cancel("Cancelled on the agent"));
                return 1;
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    private IntPtr OnKeyboard(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0 && _running && message.ToInt32() is WmKeyDown or WmSysKeyDown && Marshal.ReadInt32(data) == VkEscape)
        {
            Dispatcher.BeginInvoke(() => Cancel("Cancelled on the agent"));
            return 1;
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    private void MakeClickThrough()
    {
        var handle = new WindowInteropHelper(this).Handle;
        SetWindowLong(handle, GwlExStyle, GetWindowLong(handle, GwlExStyle) | WsExTransparent | WsExToolWindow | WsExNoActivate);
    }

    private delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public int mouseData;
        public int flags;
        public int time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hWnd, int index, int newLong);
}
