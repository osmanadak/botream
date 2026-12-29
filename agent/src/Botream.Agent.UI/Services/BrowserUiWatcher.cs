using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Threading;
using FlaUI.Core.Definitions;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Views;
using AutomationElement = FlaUI.Core.AutomationElements.AutomationElement;
using DesktopTechnology = Botream.Agent.Core.Interfaces.DesktopTechnology;

namespace Botream.Agent.UI.Services;

/// <summary>
/// Watches left clicks while a web capture runs (<c>technology: auto</c>) and captures a click on a
/// browser's own UI (native dialogs, the address bar, bubbles) as a desktop element, which the
/// Chrome extension cannot reach. Clicks on web pages, the tab strip, the title bar and other
/// programs pass through untouched.
/// <para>
/// The low-level mouse hook runs on its own message-loop thread and never does UI Automation itself:
/// a worker thread classifies the point the mouse rests on (so a click usually finds its answer
/// ready), and a click on a point not classified yet waits at most <see cref="DecisionBudget"/> for
/// the worker before it is let through. A captured click is swallowed with its button release.
/// </para>
/// </summary>
internal sealed class BrowserUiWatcher
{
    private const int WhMouseLl = 14;
    private const int WmLButtonDown = 0x0201;
    private const int WmLButtonUp = 0x0202;
    private const int WmQuit = 0x0012;
    private const int WmNcHitTest = 0x0084;
    private const uint SmtoBlock = 0x0001;
    private const uint SmtoAbortIfHung = 0x0002;
    private const uint GaRoot = 2;

    /// <summary>The longest a click waits (holding the mouse input) for an answer it does not have yet.</summary>
    private static readonly TimeSpan DecisionBudget = TimeSpan.FromMilliseconds(150);
    /// <summary>How long a classified point counts for a click; it is read again while the mouse rests.</summary>
    private static readonly TimeSpan Fresh = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan Recheck = TimeSpan.FromMilliseconds(300);
    /// <summary>The mouse rests this long before the point under it is read (not on every move).</summary>
    private static readonly TimeSpan Rest = TimeSpan.FromMilliseconds(60);

    private readonly IReadOnlyCollection<string> _browsers;
    private readonly Dispatcher _dispatcher;
    private readonly HookProc _mouseProc;
    private readonly BlockingCollection<Work> _work = [];
    private readonly TaskCompletionSource<DesktopPickResult> _outcome = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly ManualResetEventSlim _hookReady = new();
    private readonly int _ownProcessId = Environment.ProcessId;
    /// <summary>The last point the worker classified (read by the hook).</summary>
    private volatile Decision? _latest;
    /// <summary>Clicks are classified (false once a click is being captured, or after the end).</summary>
    private volatile bool _active = true;
    /// <summary>The press was swallowed: its release is swallowed too.</summary>
    private volatile bool _swallowUp;
    private volatile bool _overlayUsed;
    private uint _hookThreadId;
    private int _stopped;
    /// <summary>The hover frame (UI thread only).</summary>
    private RecorderOverlayWindow? _overlay;

    private BrowserUiWatcher(IReadOnlyCollection<string> browsers, Dispatcher dispatcher)
    {
        _browsers = browsers;
        _dispatcher = dispatcher;
        _mouseProc = OnMouse; // kept alive while the hook exists
    }

    /// <summary>What the worker found at a point: capture a click there (with the element) or let it through.</summary>
    private sealed record Decision(int X, int Y, long At, bool Capture, AutomationElement? Element);

    private abstract class Work;

    /// <summary>A click on a point the worker has no fresh answer for; the hook waits for <see cref="Done"/>.</summary>
    private sealed class Check(int x, int y) : Work
    {
        public int X { get; } = x;
        public int Y { get; } = y;
        public Decision? Result { get; set; }
        public ManualResetEventSlim Done { get; } = new();
    }

    /// <summary>A swallowed click: read the element and finish.</summary>
    private sealed class Capture(Decision decision) : Work
    {
        public Decision Decision { get; } = decision;
    }

    /// <summary>
    /// Watches until a browser UI element is captured (the result has its screenshot) or the token
    /// is cancelled (a cancelled result). The hook is removed in both cases.
    /// </summary>
    public static Task<DesktopPickResult> WatchAsync(IReadOnlyCollection<string> browsers, Dispatcher dispatcher, CancellationToken cancellationToken) =>
        new BrowserUiWatcher(browsers, dispatcher).RunAsync(cancellationToken);

    private async Task<DesktopPickResult> RunAsync(CancellationToken cancellationToken)
    {
        if (cancellationToken.IsCancellationRequested) return DesktopPickResult.Cancelled("Cancelled");
        var hookThread = new Thread(HookLoop) { IsBackground = true, Name = "Browser UI watcher hook" };
        hookThread.Start();
        _hookReady.Wait(TimeSpan.FromSeconds(2), CancellationToken.None);
        var worker = new Thread(WorkLoop) { IsBackground = true, Name = "Browser UI watcher" };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();

        DesktopPickResult result;
        using (cancellationToken.Register(() => _outcome.TrySetResult(DesktopPickResult.Cancelled("Cancelled"))))
        {
            try
            {
                result = await _outcome.Task.ConfigureAwait(false);
            }
            finally
            {
                await StopAsync().ConfigureAwait(false);
            }
        }
        // The hover frame is gone: the window with the element marked.
        return result.Status == "captured" ? await DesktopPickResults.WithScreenshotAsync(result).ConfigureAwait(false) : result;
    }

    private async Task StopAsync()
    {
        if (Interlocked.Exchange(ref _stopped, 1) == 1) return;
        _active = false;
        // A swallowed press: its release must not reach the browser either.
        for (var i = 0; i < 25 && _swallowUp; i++) await Task.Delay(20).ConfigureAwait(false);
        if (_hookThreadId != 0) PostThreadMessage(_hookThreadId, WmQuit, 0, 0);
        _work.CompleteAdding();
        if (!_overlayUsed || _dispatcher.HasShutdownStarted) return;
        try
        {
            await _dispatcher.InvokeAsync(() =>
            {
                _overlay?.Close();
                _overlay = null;
            }).Task.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
        }
        catch (Exception exception) when (exception is TimeoutException or TaskCanceledException or InvalidOperationException)
        {
            // The tray app is closing.
        }
    }

    // ─── Hook thread (must return quickly: it holds the mouse input of the whole desktop) ───

    private void HookLoop()
    {
        _hookThreadId = GetCurrentThreadId();
        var module = GetModuleHandle(Process.GetCurrentProcess().MainModule?.ModuleName);
        var hook = SetWindowsHookEx(WhMouseLl, _mouseProc, module, 0);
        _hookReady.Set();
        if (hook == 0) return; // no desktop: the extension still captures web pages
        try
        {
            // Low-level hooks are called through this thread's message loop.
            while (GetMessage(out var message, 0, 0, 0) > 0)
            {
                TranslateMessage(ref message);
                DispatchMessage(ref message);
            }
        }
        finally
        {
            UnhookWindowsHookEx(hook);
        }
    }

    private nint OnMouse(int code, nint message, nint data)
    {
        if (code >= 0)
        {
            var kind = message.ToInt32();
            if (kind == WmLButtonUp && _swallowUp)
            {
                _swallowUp = false;
                return 1;
            }
            if (kind == WmLButtonDown && _active && _stopped == 0)
            {
                var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(data);
                if (Decide(info.pt.X, info.pt.Y) is { Capture: true } decision && TryCapture(decision))
                {
                    _swallowUp = true;
                    return 1;
                }
            }
        }
        return CallNextHookEx(0, code, message, data);
    }

    /// <summary>The worker's answer for a point: the fresh one it has, else one it finds within the budget; null lets the click through.</summary>
    private Decision? Decide(int x, int y)
    {
        if (_latest is { } latest && latest.X == x && latest.Y == y && Stopwatch.GetElapsedTime(latest.At) < Fresh) return latest;
        var check = new Check(x, y);
        try
        {
            if (!_work.TryAdd(check)) return null;
        }
        catch (InvalidOperationException)
        {
            return null; // stopped
        }
        return check.Done.Wait(DecisionBudget) ? check.Result : null;
    }

    private bool TryCapture(Decision decision)
    {
        _active = false;
        try
        {
            if (_work.TryAdd(new Capture(decision))) return true;
        }
        catch (InvalidOperationException)
        {
            // Stopped meanwhile.
        }
        return false;
    }

    // ─── Worker: classifies points and reads the captured element ───────

    private void WorkLoop()
    {
        // Like recorded steps, the element is read with UIA3 (the result's technology says so).
        using var inspector = new DesktopElementInspector(DesktopTechnology.Uia3);
        var processNames = new Dictionary<int, string>();
        var lastCursor = new POINT { X = int.MinValue };
        var restSince = Stopwatch.GetTimestamp();
        var highlighted = false;
        while (!_work.IsCompleted)
        {
            Work? next;
            try
            {
                if (!_work.TryTake(out next, 40)) next = null;
            }
            catch (InvalidOperationException)
            {
                return;
            }
            switch (next)
            {
                case Check check:
                    check.Result = _latest = Classify(check.X, check.Y, inspector, processNames);
                    check.Done.Set();
                    continue;
                case Capture capture:
                    if (highlighted) Highlight(null);
                    highlighted = false;
                    if (TryInspect(capture.Decision, inspector) is { } result)
                    {
                        _outcome.TrySetResult(result);
                        return;
                    }
                    // The element went away: the click had no effect; the next one is classified again.
                    _latest = null;
                    _active = true;
                    continue;
            }

            // Hovering: classify the point the mouse rests on (and frame it when a click would capture it).
            if (_stopped != 0 || !GetCursorPos(out var cursor)) continue;
            if (cursor.X != lastCursor.X || cursor.Y != lastCursor.Y)
            {
                lastCursor = cursor;
                restSince = Stopwatch.GetTimestamp();
                continue;
            }
            if (Stopwatch.GetElapsedTime(restSince) < Rest) continue;
            if (_latest is { } known && known.X == cursor.X && known.Y == cursor.Y && Stopwatch.GetElapsedTime(known.At) < Recheck) continue;
            var decision = Classify(cursor.X, cursor.Y, inspector, processNames);
            _latest = decision;
            if (decision.Capture || highlighted)
            {
                highlighted = decision.Capture;
                Highlight(decision.Capture ? decision.Element : null);
            }
        }
    }

    private DesktopPickResult? TryInspect(Decision decision, DesktopElementInspector inspector)
    {
        if (decision.Element is not { } element) return null;
        try
        {
            return DesktopPickResults.Captured(inspector.Inspect(element));
        }
        catch (Exception exception) when (IsUiaFailure(exception))
        {
            return null;
        }
    }

    /// <summary>Whether a click at the point is on a browser's own UI. Cheap Win32 checks first; UI Automation only over a browser's client area.</summary>
    private Decision Classify(int x, int y, DesktopElementInspector inspector, Dictionary<int, string> processNames)
    {
        var pass = new Decision(x, y, Stopwatch.GetTimestamp(), false, null);
        try
        {
            var root = GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), GaRoot);
            if (root == 0) return pass;
            GetWindowThreadProcessId(root, out var processId);
            if (processId == _ownProcessId || !BrowserUiRules.IsBrowserProcess(ProcessName(processId, processNames), _browsers)) return pass;
            // The caption, frame and window buttons move and size the window.
            if (SendMessageTimeout(root, WmNcHitTest, 0, MakePoint(x, y), SmtoBlock | SmtoAbortIfHung, 50, out var hit) != 0
                && BrowserUiRules.IsNonClientHit((int)(long)hit)) return pass;

            var element = inspector.ElementAt(x, y);
            if (element is null) return pass;
            if (!BrowserUiRules.IsBrowserProcess(ProcessName(element.Properties.ProcessId.ValueOrDefault, processNames), _browsers)) return pass;
            return BrowserUiRules.IsBrowserUi(Chain(element)) ? pass with { Capture = true, Element = element } : pass;
        }
        catch (Exception exception) when (IsUiaFailure(exception))
        {
            return pass; // the element vanished, or an elevated / hung window
        }
    }

    /// <summary>The element and its ancestors up to its top-level window, read only as far as the rules need.</summary>
    private static IEnumerable<BrowserUiNode> Chain(AutomationElement element)
    {
        var walker = element.Automation.TreeWalkerFactory.GetControlViewWalker();
        var desktop = element.Automation.GetDesktop();
        for (var current = element; current is not null && !current.Equals(desktop); current = walker.GetParent(current))
        {
            var type = current.Properties.ControlType.ValueOrDefault;
            yield return type == ControlType.Document
                ? new BrowserUiNode(type.ToString(), current.Patterns.Value.PatternOrDefault?.Value.ValueOrDefault)
                : new BrowserUiNode(type.ToString());
        }
    }

    private static string ProcessName(int processId, Dictionary<int, string> names)
    {
        if (names.TryGetValue(processId, out var known)) return known;
        string name;
        try
        {
            using var process = Process.GetProcessById(processId);
            name = process.ProcessName;
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
        {
            name = string.Empty;
        }
        names[processId] = name;
        return name;
    }

    private static bool IsUiaFailure(Exception exception) =>
        exception is COMException or TimeoutException or UnauthorizedAccessException or InvalidOperationException or NotSupportedException
            or FlaUI.Core.Exceptions.ElementNotAvailableException or FlaUI.Core.Exceptions.PropertyNotSupportedException;

    /// <summary>Frames the element a click would capture, like the desktop picker; null hides the frame.</summary>
    private void Highlight(AutomationElement? element)
    {
        System.Drawing.Rectangle bounds = default;
        var label = string.Empty;
        if (element is not null)
        {
            try
            {
                (bounds, label) = DesktopElementInspector.Preview(element);
            }
            catch (Exception exception) when (IsUiaFailure(exception))
            {
                return;
            }
        }
        if (element is not null) _overlayUsed = true;
        else if (!_overlayUsed) return;
        _dispatcher.BeginInvoke(() =>
        {
            if (_stopped != 0) return;
            if (element is null)
            {
                _overlay?.HideHover();
                return;
            }
            if (_overlay is null)
            {
                _overlay = new RecorderOverlayWindow();
                _overlay.ShowOnScreen();
            }
            _overlay.ShowHover(bounds, label);
        });
    }

    private static nint MakePoint(int x, int y) => (nint)(((y & 0xFFFF) << 16) | (x & 0xFFFF));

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
    private struct Msg
    {
        public nint Hwnd;
        public uint Message;
        public nint WParam;
        public nint LParam;
        public uint Time;
        public int X;
        public int Y;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint SetWindowsHookEx(int idHook, HookProc lpfn, nint hMod, uint dwThreadId);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(nint hhk);

    [DllImport("user32.dll")]
    private static extern nint CallNextHookEx(nint hhk, int nCode, nint wParam, nint lParam);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out Msg message, nint hwnd, uint filterMin, uint filterMax);

    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref Msg message);

    [DllImport("user32.dll")]
    private static extern nint DispatchMessage(ref Msg message);

    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint threadId, int message, nint wParam, nint lParam);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern nint GetModuleHandle(string? lpModuleName);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    private static extern nint WindowFromPoint(POINT point);

    [DllImport("user32.dll")]
    private static extern nint GetAncestor(nint window, uint flags);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(nint window, out int processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern nint SendMessageTimeout(nint window, int message, nint wParam, nint lParam, uint flags, uint timeout, out nint result);
}
