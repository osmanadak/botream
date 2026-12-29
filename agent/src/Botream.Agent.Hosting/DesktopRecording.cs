namespace Botream.Agent.Hosting;

/// <summary>The top-level window a desktop step happened in (capturedWindowSchema in @botream/shared).</summary>
public sealed record RecordedWindow(string Title, string? Path, string ProcessName);

/// <summary>
/// One thing the user did on the desktop while recording, as recordedStepSchema in @botream/shared
/// describes it (source <c>desktop</c>): a click on an element (<see cref="DesktopElement"/>, the
/// shape of capturedDesktopElementSchema), keys typed into a window, or the mouse wheel / a drag
/// at window positions (<see cref="Mouse"/>).
/// </summary>
public sealed record DesktopRecordedStep(string Action, long At, RecordedWindow Window, object? DesktopElement = null, string? Keys = null, bool Secret = false)
{
    /// <summary>scroll / drag: positions from the window's top-left corner and the wheel notches.</summary>
    public MouseGesture? Mouse { get; init; }

    /// <summary>Element steps: the window with the element marked (captureScreenshotUploadSchema in @botream/shared).</summary>
    public object? Screenshot { get; init; }

    /// <summary>The JSON the server expects (camelCase, absent values left out).</summary>
    public Dictionary<string, object?> ToPayload()
    {
        var payload = new Dictionary<string, object?>
        {
            ["action"] = Action,
            ["source"] = "desktop",
            ["at"] = At,
            ["window"] = new { title = Window.Title, path = Window.Path, processName = Window.ProcessName },
        };
        if (DesktopElement is not null) payload["desktopElement"] = DesktopElement;
        if (Screenshot is not null) payload["screenshot"] = Screenshot;
        if (Keys is not null) payload["keys"] = Keys;
        if (Secret) payload["secret"] = true;
        if (Mouse is { } mouse)
        {
            payload["x"] = mouse.X;
            payload["y"] = mouse.Y;
            if (mouse.ToX is { } toX) payload["tox"] = toX;
            if (mouse.ToY is { } toY) payload["toy"] = toY;
            if (mouse.Amount != 0) payload["amount"] = Math.Round(mouse.Amount, 2);
        }
        return payload;
    }
}

/// <summary>A wheel turn (<see cref="Amount"/> notches, positive up) or a drag (to <see cref="ToX"/>, <see cref="ToY"/>), in window pixels.</summary>
public sealed record MouseGesture(int X, int Y, int? ToX = null, int? ToY = null, double Amount = 0);

/// <summary>A window's place on the screen (physical pixels), to count mouse positions from its corner.</summary>
public readonly record struct WindowBounds(int X, int Y, int Width, int Height);

/// <summary>A desktop recording in progress (see <see cref="IDesktopRecorder"/>).</summary>
public interface IDesktopRecording : IAsyncDisposable
{
    /// <summary>Raised once when the user clicks Stop on the desktop recording bar.</summary>
    event Action? StopRequested;

    /// <summary>Ends the recording and returns its steps in the order they happened.</summary>
    Task<IReadOnlyList<DesktopRecordedStep>> StopAsync();
}

/// <summary>
/// Records clicks on UI Automation elements and what is typed in other programs' windows, with a
/// frame around the element under the mouse. Provided by hosts in the user's session (the tray
/// app); the Windows service has no desktop and registers none.
/// </summary>
public interface IDesktopRecorder
{
    /// <summary>
    /// Starts recording. Clicks and keys in processes for which <paramref name="skipProcess"/>
    /// answers true (by process name, e.g. <c>chrome</c>: browsers the extension records) and in
    /// <paramref name="editorWindow"/> (the editor the recording was started from) are left out.
    /// </summary>
    IDesktopRecording Start(Func<string, bool> skipProcess, nint editorWindow = 0);
}

/// <summary>
/// Turns what the recorder observes into steps: clicks as they come (a second click at the same
/// place soon after becomes a double click), keys collected per window into one <c>keys</c> step
/// until the user clicks or switches windows. Thread safe.
/// </summary>
public sealed class DesktopRecordingTimeline(TimeSpan doubleClickTime, int doubleClickDistance = 4)
{
    private readonly object _gate = new();
    private readonly List<DesktopRecordedStep> _steps = [];
    private (long At, int X, int Y, string Button)? _lastClick;
    /// <summary>The wheel turning now: where on the screen and when it last moved, to add more notches to the same step.</summary>
    private (long At, int ScreenX, int ScreenY)? _lastScroll;
    private PendingKeys? _keys;

    private sealed class PendingKeys(RecordedWindow window, long at, bool secret)
    {
        public RecordedWindow Window { get; } = window;

        public long At { get; } = at;

        public bool Secret { get; } = secret;

        public System.Text.StringBuilder Text { get; } = new();
    }

    /// <summary>Raised (outside the lock) with each step as it is recorded or changed, for the bar.</summary>
    public event Action<DesktopRecordedStep>? Recorded;

    public int Count
    {
        get
        {
            lock (_gate) return _steps.Count + (_keys is null ? 0 : 1);
        }
    }

    /// <summary>
    /// True when a press at this place and time is the second click of a double click (the
    /// element is then not inspected again; <see cref="AddClick"/> turns the last click into a double click).
    /// </summary>
    public bool IsDoubleClick(long at, int x, int y, string button)
    {
        lock (_gate) return IsDoubleClickLocked(at, x, y, button);
    }

    /// <summary>
    /// A click (left or right) on an element, with the window's <paramref name="screenshot"/>; null
    /// <paramref name="element"/> with a double click (which keeps the first click's picture).
    /// </summary>
    public void AddClick(long at, int x, int y, string button, RecordedWindow window, object? element, object? screenshot = null)
    {
        DesktopRecordedStep? flushed;
        DesktopRecordedStep step;
        lock (_gate)
        {
            flushed = FlushKeys();
            _lastScroll = null;
            if (IsDoubleClickLocked(at, x, y, button))
            {
                step = _steps[^1] with { Action = "doubleclick" };
                _steps[^1] = step;
                _lastClick = null;
            }
            else
            {
                if (element is null) return;
                step = new DesktopRecordedStep(button == "right" ? "rightclick" : "click", at, window, element) { Screenshot = screenshot };
                _steps.Add(step);
                _lastClick = (at, x, y, button);
            }
        }
        if (flushed is not null) Recorded?.Invoke(flushed);
        Recorded?.Invoke(step);
    }

    private bool IsDoubleClickLocked(long at, int x, int y, string button) =>
        button == "left" && _lastClick is { } last && last.Button == "left"
        && at - last.At <= doubleClickTime.TotalMilliseconds
        && Math.Abs(x - last.X) <= doubleClickDistance && Math.Abs(y - last.Y) <= doubleClickDistance
        && _steps.Count > 0 && _steps[^1].Action == "click";

    /// <summary>
    /// The mouse wheel turned at a screen point over a window (<paramref name="notches"/>: positive
    /// up). Turns that go on at the same place soon after add to the same step.
    /// </summary>
    public void AddScroll(long at, int x, int y, double notches, RecordedWindow window, WindowBounds bounds)
    {
        DesktopRecordedStep? flushed;
        DesktopRecordedStep step;
        lock (_gate)
        {
            flushed = FlushKeys();
            _lastClick = null;
            var goesOn = _lastScroll is { } last && at - last.At <= ScrollPauseMs
                && Math.Abs(x - last.ScreenX) <= ScrollDistance && Math.Abs(y - last.ScreenY) <= ScrollDistance
                && _steps.Count > 0 && _steps[^1].Action == "scroll" && _steps[^1].Window == window;
            if (goesOn)
            {
                var previous = _steps[^1];
                step = previous with { Mouse = previous.Mouse! with { Amount = previous.Mouse.Amount + notches } };
                _steps[^1] = step;
            }
            else
            {
                step = new DesktopRecordedStep("scroll", at, window) { Mouse = new MouseGesture(x - bounds.X, y - bounds.Y, Amount: notches) };
                _steps.Add(step);
            }
            _lastScroll = (at, x, y);
        }
        if (flushed is not null) Recorded?.Invoke(flushed);
        Recorded?.Invoke(step);
    }

    /// <summary>
    /// The left button went up at a screen point: when it moved far enough since it went down (the
    /// click just recorded), that click becomes a drag from there to here. True when it did.
    /// </summary>
    public bool CompleteDrag(int x, int y, WindowBounds bounds, int dragDistance = 4)
    {
        DesktopRecordedStep step;
        lock (_gate)
        {
            if (_lastClick is not { Button: "left" } down || Math.Max(Math.Abs(x - down.X), Math.Abs(y - down.Y)) <= dragDistance) return false;
            if (_steps.Count == 0 || _steps[^1].Action != "click") return false;
            step = _steps[^1] with
            {
                Action = "drag",
                DesktopElement = null,
                Screenshot = null,
                Mouse = new MouseGesture(down.X - bounds.X, down.Y - bounds.Y, x - bounds.X, y - bounds.Y),
            };
            _steps[^1] = step;
            _lastClick = null;
        }
        Recorded?.Invoke(step);
        return true;
    }

    /// <summary>A new press that is not a double click: the last click is no longer the one a release may turn into a drag.</summary>
    public void ForgetPress()
    {
        lock (_gate) _lastClick = null;
    }

    /// <summary>A pause in the wheel this long (ms) starts a new scroll step.</summary>
    private const int ScrollPauseMs = 1500;

    /// <summary>The wheel this far (px) from where it turned before starts a new scroll step.</summary>
    private const int ScrollDistance = 40;

    /// <summary>
    /// What one key press typed (a character, <c>[KEY]</c> or <c>[CTRL+KEY]</c>) in a window. A
    /// password field's keys are noted as a secret step without the keys.
    /// </summary>
    public void AddKeys(long at, RecordedWindow window, string text, bool secret)
    {
        DesktopRecordedStep? flushed = null;
        lock (_gate)
        {
            if (_keys is not null && (_keys.Window != window || _keys.Secret != secret)) flushed = FlushKeys();
            _keys ??= new PendingKeys(window, at, secret);
            if (!secret) _keys.Text.Append(text);
            _lastClick = null;
            _lastScroll = null;
        }
        if (flushed is not null) Recorded?.Invoke(flushed);
    }

    /// <summary>All steps so far, the keys being typed included.</summary>
    public IReadOnlyList<DesktopRecordedStep> Finish()
    {
        DesktopRecordedStep? flushed;
        List<DesktopRecordedStep> steps;
        lock (_gate)
        {
            flushed = FlushKeys();
            steps = [.. _steps];
        }
        if (flushed is not null) Recorded?.Invoke(flushed);
        return steps;
    }

    private DesktopRecordedStep? FlushKeys()
    {
        var pending = _keys;
        _keys = null;
        if (pending is null || (!pending.Secret && pending.Text.Length == 0)) return null;
        var step = new DesktopRecordedStep("keys", pending.At, pending.Window, Keys: pending.Secret ? null : pending.Text.ToString(), Secret: pending.Secret);
        _steps.Add(step);
        return step;
    }
}
