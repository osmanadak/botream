using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Extensions.Logging;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Views;
using AutomationElement = FlaUI.Core.AutomationElements.AutomationElement;

namespace Botream.Agent.UI.Services;

/// <summary>Starts desktop recordings on the UI thread (the hooks need its message loop).</summary>
public sealed class DesktopRecorder(ILogger<DesktopRecorder> logger) : IDesktopRecorder
{
    public IDesktopRecording Start(Func<string, bool> skipProcess, nint editorWindow = 0)
    {
        var session = new DesktopRecordingSession(skipProcess, editorWindow, logger);
        Application.Current.Dispatcher.Invoke(session.Start);
        return session;
    }
}

/// <summary>
/// One desktop recording. Low-level hooks note every click and key press (and pass them on
/// untouched); a worker thread reads the clicked element with UI Automation right away, while the
/// program still shows it, and follows the mouse for the hover frame. Keys are turned into
/// sendkeys text in the hook, with the keyboard layout of the window they go to.
/// </summary>
internal sealed class DesktopRecordingSession : IDesktopRecording
{
    private const int WhMouseLl = 14;
    private const int WhKeyboardLl = 13;
    private const int WmLButtonDown = 0x0201;
    private const int WmLButtonUp = 0x0202;
    private const int WmMouseWheel = 0x020A;
    private const int SmCxDrag = 68;
    private const int WmRButtonDown = 0x0204;
    private const int WmKeyDown = 0x0100;
    private const int WmSysKeyDown = 0x0104;
    private const int VkPacket = 0xE7;

    private abstract record RecorderEvent(long At);
    private sealed record ClickEvent(long At, int X, int Y, string Button) : RecorderEvent(At);
    private sealed record KeyEvent(long At, nint Window, string Text) : RecorderEvent(At);
    private sealed record WheelEvent(long At, int X, int Y, int Delta) : RecorderEvent(At);
    private sealed record ButtonUpEvent(long At, int X, int Y) : RecorderEvent(At);

    private readonly Func<string, bool> _skipProcess;
    /// <summary>The editor the recording was started from: its clicks and keys are not part of the task.</summary>
    private readonly nint _editorWindow;
    private readonly ILogger _logger;
    private readonly HookProc _mouseProc;
    private readonly HookProc _keyboardProc;
    private readonly BlockingCollection<RecorderEvent> _events = [];
    private readonly DesktopRecordingTimeline _timeline = new(TimeSpan.FromMilliseconds(GetDoubleClickTime()));
    private readonly TaskCompletionSource _workerDone = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly int _ownProcessId = Environment.ProcessId;
    private Dispatcher? _dispatcher;
    private RecorderOverlayWindow? _overlay;
    private RecorderBarWindow? _bar;
    private nint _mouseHook;
    private nint _keyboardHook;
    private int _stopped;
    /// <summary>The left button's press was recorded (its release may make the click a drag).</summary>
    private bool _leftDownRecorded;
    /// <summary>The window of the last recorded click, for the positions of a drag that started there (worker thread).</summary>
    private WindowBounds _lastClickWindow;
    private int _stopRequested;
    private IReadOnlyList<DesktopRecordedStep>? _result;

    public DesktopRecordingSession(Func<string, bool> skipProcess, nint editorWindow, ILogger logger)
    {
        _skipProcess = skipProcess;
        _editorWindow = editorWindow;
        _logger = logger;
        // Keep the delegates alive while the hooks exist.
        _mouseProc = OnMouse;
        _keyboardProc = OnKeyboard;
    }

    public event Action? StopRequested;

    /// <summary>On the UI thread: windows, hooks and the worker.</summary>
    public void Start()
    {
        _dispatcher = Dispatcher.CurrentDispatcher;
        _overlay = new RecorderOverlayWindow();
        _overlay.ShowOnScreen();
        _bar = new RecorderBarWindow();
        _bar.StopClicked += () =>
        {
            if (Interlocked.Exchange(ref _stopRequested, 1) == 0) StopRequested?.Invoke();
        };
        _bar.Update(0, Loc.T("click and type in your programs"));
        _bar.Show();
        _timeline.Recorded += step => _dispatcher.BeginInvoke(() => _bar?.Update(_timeline.Count, Describe(step)));

        var module = GetModuleHandle(Process.GetCurrentProcess().MainModule?.ModuleName);
        _mouseHook = SetWindowsHookEx(WhMouseLl, _mouseProc, module, 0);
        _keyboardHook = SetWindowsHookEx(WhKeyboardLl, _keyboardProc, module, 0);
        var worker = new Thread(Work) { IsBackground = true, Name = "Desktop recorder" };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
    }

    public async Task<IReadOnlyList<DesktopRecordedStep>> StopAsync()
    {
        if (Interlocked.Exchange(ref _stopped, 1) == 0)
        {
            if (_dispatcher is { } dispatcher) await dispatcher.InvokeAsync(Unhook);
            _events.CompleteAdding();
            // The clicks and keys still queued are part of the recording.
            await _workerDone.Task.WaitAsync(TimeSpan.FromSeconds(10)).ConfigureAwait(false);
            _result = _timeline.Finish();
            if (_dispatcher is { } windows) await windows.InvokeAsync(CloseWindows);
        }
        return _result ?? [];
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            await StopAsync();
        }
        catch (TimeoutException)
        {
            // The worker is stuck in UI Automation (a hung program); it ends with the process.
        }
    }

    private void Unhook()
    {
        if (_mouseHook != 0) UnhookWindowsHookEx(_mouseHook);
        if (_keyboardHook != 0) UnhookWindowsHookEx(_keyboardHook);
        _mouseHook = _keyboardHook = 0;
    }

    private void CloseWindows()
    {
        _overlay?.Close();
        _bar?.Close();
        _overlay = null;
        _bar = null;
    }

    /// <summary>The bar's line about a recorded step (the step itself is not translated).</summary>
    private static string Describe(DesktopRecordedStep step) => step.Action switch
    {
        "keys" when step.Secret => Loc.T("Password typed in {window} (not recorded)", ("window", step.Window.Title)),
        "keys" => Loc.T("Typed {keys} in {window}", ("keys", Shorten(step.Keys ?? string.Empty, 40)), ("window", Shorten(step.Window.Title, 30))),
        "doubleclick" => Loc.T("Double-clicked {element}", ("element", ElementName(step))),
        "scroll" => Loc.T(
            step.Mouse?.Amount >= 0 ? "Scrolled up {amount} in {window}" : "Scrolled down {amount} in {window}",
            ("amount", Math.Abs(step.Mouse?.Amount ?? 0).ToString("0.##", Loc.Culture)),
            ("window", Shorten(step.Window.Title, 30))),
        "drag" => Loc.T("Dragged in {window}", ("window", Shorten(step.Window.Title, 30))),
        "rightclick" => Loc.T("Right-clicked {element}", ("element", ElementName(step))),
        _ => Loc.T("Clicked {element}", ("element", ElementName(step))),
    };

    private static string ElementName(DesktopRecordedStep step) =>
        step.DesktopElement is Dictionary<string, object?> element
            ? $"{element.GetValueOrDefault("controlType")} {(element.GetValueOrDefault("name") is string { Length: > 0 } name ? $"“{Shorten(name, 30)}”" : string.Empty)}".Trim()
            : Loc.T("an element");

    private static string Shorten(string value, int length) => value.Length <= length ? value : value[..(length - 1)] + "…";

    // ─── Worker: reads clicked elements and follows the mouse ──────────

    private void Work()
    {
        try
        {
            // Recorded steps carry no --technology, so they are read with UIA3 (what runs them by default first).
            using var inspector = new DesktopElementInspector(Botream.Agent.Core.Interfaces.DesktopTechnology.Uia3);
            var windows = new Dictionary<nint, RecordedWindow?>();
            var lastCursor = new POINT { X = int.MinValue };
            while (!_events.IsCompleted)
            {
                if (_events.TryTake(out var next, 60))
                {
                    try
                    {
                        Handle(next, inspector, windows);
                    }
                    catch (Exception exception) when (exception is COMException or TimeoutException or UnauthorizedAccessException or InvalidOperationException)
                    {
                        // The element or window vanished while it was read: that step is left out.
                        _logger.LogDebug(exception, "A desktop recording step could not be read");
                    }
                    continue;
                }
                if (_stopped == 0 && GetCursorPos(out var cursor) && (cursor.X != lastCursor.X || cursor.Y != lastCursor.Y))
                {
                    lastCursor = cursor;
                    FollowMouse(inspector, cursor);
                }
            }
        }
        finally
        {
            _workerDone.TrySetResult();
        }
    }

    private void Handle(RecorderEvent next, DesktopElementInspector inspector, Dictionary<nint, RecordedWindow?> windows)
    {
        switch (next)
        {
            case ClickEvent click when _timeline.IsDoubleClick(click.At, click.X, click.Y, click.Button):
                _timeline.AddClick(click.At, click.X, click.Y, click.Button, new RecordedWindow(string.Empty, null, string.Empty), null);
                break;
            case ClickEvent click:
            {
                _timeline.ForgetPress();
                var element = inspector.ElementAt(click.X, click.Y);
                if (element is null || _skipProcess(DesktopElementInspector.ProcessNameOf(element))) return;
                var inspected = inspector.Inspect(element);
                var window = new RecordedWindow(inspected.Window.Title, inspected.Window.Path, inspected.Window.ProcessName);
                _timeline.AddClick(click.At, click.X, click.Y, click.Button, window, ElementPayload(inspected), Picture(inspected));
                _lastClickWindow = new WindowBounds(inspected.WindowBounds.X, inspected.WindowBounds.Y, inspected.WindowBounds.Width, inspected.WindowBounds.Height);
                var clicked = $"{inspected.ControlType}{(inspected.Name.Length > 0 ? $" “{Shorten(inspected.Name, 30)}”" : string.Empty)}";
                var label = Loc.T(click.Button == "right" ? "Right-clicked {element}" : "Clicked {element}", ("element", clicked));
                _dispatcher?.BeginInvoke(() => _overlay?.Flash(inspected.Bounds, label));
                break;
            }
            case ButtonUpEvent up:
                _timeline.CompleteDrag(up.X, up.Y, _lastClickWindow, Math.Max(4, GetSystemMetrics(SmCxDrag)));
                break;
            case WheelEvent wheel:
            {
                if (inspector.WindowAt(wheel.X, wheel.Y) is not { } hit || _skipProcess(hit.Window.ProcessName)) return;
                var window = new RecordedWindow(hit.Window.Title, hit.Window.Path, hit.Window.ProcessName);
                _timeline.AddScroll(wheel.At, wheel.X, wheel.Y, wheel.Delta / 120.0, window, new WindowBounds(hit.Bounds.X, hit.Bounds.Y, hit.Bounds.Width, hit.Bounds.Height));
                break;
            }
            case KeyEvent key:
            {
                if (!windows.TryGetValue(key.Window, out var window))
                {
                    // One description per window, so a title that changes while typing ("*Untitled") keeps the keys together.
                    var described = inspector.WindowOf(key.Window);
                    window = described is null ? null : new RecordedWindow(described.Title, described.Path, described.ProcessName);
                    windows[key.Window] = window;
                }
                if (window is null || _skipProcess(window.ProcessName)) return;
                _timeline.AddKeys(key.At, window, key.Text, inspector.FocusIsPassword());
                break;
            }
        }
    }

    /// <summary>The element as a desktop capture describes it (capturedDesktopElementSchema), without a screenshot.</summary>
    private static Dictionary<string, object?> ElementPayload(InspectedElement element) => new()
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
    };

    /// <summary>Recording pictures are smaller than a capture's: a recording carries many of them.</summary>
    private const int PictureMaxWidth = 1280;
    private const long PictureQuality = 60L;

    /// <summary>
    /// Screenshot data the desktop part of a recording may carry (characters of base64): it goes to
    /// the server in one message with the browser's steps; later clicks go without a picture.
    /// </summary>
    private const int PictureBudget = 5 * 1024 * 1024;

    /// <summary>Characters of screenshot data so far (worker thread).</summary>
    private int _pictureChars;

    /// <summary>
    /// The window with the clicked element marked (captureScreenshotUploadSchema), taken right
    /// away; the recorder's frame and bar are left out of screen pictures. Null past the budget
    /// or when the screen cannot be read (a locked screen).
    /// </summary>
    private object? Picture(InspectedElement element)
    {
        if (_pictureChars >= PictureBudget) return null;
        try
        {
            if (ElementScreenshot.Take(element.WindowBounds, element.Bounds, PictureMaxWidth, PictureQuality) is not { } image) return null;
            _pictureChars += image.DataUrl.Length;
            if (_pictureChars > PictureBudget) return null;
            return new
            {
                image = image.DataUrl,
                width = image.Width,
                height = image.Height,
                highlight = new { x = image.Highlight.X, y = image.Highlight.Y, width = image.Highlight.Width, height = image.Highlight.Height },
            };
        }
        catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or ExternalException or ArgumentException)
        {
            return null;
        }
    }

    private void FollowMouse(DesktopElementInspector inspector, POINT cursor)
    {
        AutomationElement? element = InEditor(cursor.X, cursor.Y) ? null : inspector.ElementAt(cursor.X, cursor.Y);
        if (element is null || _skipProcess(DesktopElementInspector.ProcessNameOf(element)))
        {
            _dispatcher?.BeginInvoke(() => _overlay?.HideHover());
            return;
        }
        try
        {
            var (bounds, label) = DesktopElementInspector.Preview(element);
            _dispatcher?.BeginInvoke(() => _overlay?.ShowHover(bounds, label));
        }
        catch (COMException)
        {
            // The element vanished while we looked at it.
        }
    }

    // ─── Hooks (on the UI thread; must return quickly) ─────────────────

    private nint OnMouse(int code, nint message, nint data)
    {
        if (code >= 0 && _stopped == 0)
        {
            var kind = message.ToInt32();
            if (kind is WmLButtonDown or WmRButtonDown or WmLButtonUp or WmMouseWheel)
            {
                var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(data);
                var onBar = _bar?.ScreenBounds.Contains(info.pt.X, info.pt.Y) == true;
                // Input sent by remote-control tools (AnyDesk, TeamViewer) and the on-screen keyboard is the user's too;
                // no task runs while recording, so nothing else injects input.
                var recorded = !onBar && !InEditor(info.pt.X, info.pt.Y);
                switch (kind)
                {
                    case WmLButtonDown or WmRButtonDown:
                        if (kind == WmLButtonDown) _leftDownRecorded = recorded;
                        if (recorded) Enqueue(new ClickEvent(Now(), info.pt.X, info.pt.Y, kind == WmRButtonDown ? "right" : "left"));
                        break;
                    case WmLButtonUp:
                        // Only the release of a recorded press: it may turn that click into a drag.
                        if (_leftDownRecorded) Enqueue(new ButtonUpEvent(Now(), info.pt.X, info.pt.Y));
                        _leftDownRecorded = false;
                        break;
                    case WmMouseWheel:
                        if (recorded) Enqueue(new WheelEvent(Now(), info.pt.X, info.pt.Y, (short)(info.mouseData >> 16)));
                        break;
                }
            }
        }
        return CallNextHookEx(0, code, message, data);
    }

    private nint OnKeyboard(int code, nint message, nint data)
    {
        if (code >= 0 && _stopped == 0 && message.ToInt32() is WmKeyDown or WmSysKeyDown)
        {
            var info = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(data);
            var foreground = GetForegroundWindow();
            GetWindowThreadProcessId(foreground, out var processId);
            if (processId != _ownProcessId && (_editorWindow == 0 || foreground != _editorWindow))
            {
                var modifiers = new KeyModifiers(
                    Ctrl: Down(0x11),
                    Alt: Down(0x12),
                    Shift: Down(0x10),
                    Win: Down(0x5B) || Down(0x5C));
                // VK_PACKET: on-screen keyboards, IMEs and remote tools send the character itself in the scan code.
                var character = info.vkCode == VkPacket ? ((char)info.scanCode).ToString() : KeyboardText.Character(info.vkCode, info.scanCode, modifiers, foreground);
                if (KeyboardText.Text(info.vkCode, modifiers, character) is { } text) Enqueue(new KeyEvent(Now(), foreground, text));
            }
        }
        return CallNextHookEx(0, code, message, data);
    }

    private void Enqueue(RecorderEvent next)
    {
        try
        {
            _events.TryAdd(next);
        }
        catch (InvalidOperationException)
        {
            // The recording has just stopped.
        }
    }

    /// <summary>True for a point on the editor window the recording was started from.</summary>
    private bool InEditor(int x, int y) => _editorWindow != 0 && GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2) == _editorWindow;

    private static bool Down(int virtualKey) => (GetAsyncKeyState(virtualKey) & 0x8000) != 0;

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    private delegate nint HookProc(int code, nint message, nint data);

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
        public nint dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public int vkCode;
        public int scanCode;
        public int flags;
        public int time;
        public nint dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint SetWindowsHookEx(int idHook, HookProc lpfn, nint hMod, uint dwThreadId);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(nint hhk);

    [DllImport("user32.dll")]
    private static extern nint CallNextHookEx(nint hhk, int nCode, nint wParam, nint lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern nint GetModuleHandle(string? lpModuleName);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int virtualKey);

    [DllImport("user32.dll")]
    private static extern nint GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(nint window, out int processId);

    [DllImport("user32.dll")]
    private static extern uint GetDoubleClickTime();

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);

    [DllImport("user32.dll")]
    private static extern nint WindowFromPoint(POINT point);

    [DllImport("user32.dll")]
    private static extern nint GetAncestor(nint window, uint flags);
}
