namespace Task1.Agent.Hosting;

/// <summary>The top-level window a desktop step happened in (capturedWindowSchema in @task1/shared).</summary>
public sealed record RecordedWindow(string Title, string? Path, string ProcessName);

/// <summary>
/// One thing the user did on the desktop while recording, as recordedStepSchema in @task1/shared
/// describes it (source <c>desktop</c>): a click on an element (<see cref="DesktopElement"/>, the
/// shape of capturedDesktopElementSchema) or keys typed into a window.
/// </summary>
public sealed record DesktopRecordedStep(string Action, long At, RecordedWindow Window, object? DesktopElement = null, string? Keys = null, bool Secret = false)
{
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
        if (Keys is not null) payload["keys"] = Keys;
        if (Secret) payload["secret"] = true;
        return payload;
    }
}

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

    /// <summary>A click (left or right) on an element; null <paramref name="element"/> with a double click.</summary>
    public void AddClick(long at, int x, int y, string button, RecordedWindow window, object? element)
    {
        DesktopRecordedStep? flushed;
        DesktopRecordedStep step;
        lock (_gate)
        {
            flushed = FlushKeys();
            if (IsDoubleClickLocked(at, x, y, button))
            {
                step = _steps[^1] with { Action = "doubleclick" };
                _steps[^1] = step;
                _lastClick = null;
            }
            else
            {
                if (element is null) return;
                step = new DesktopRecordedStep(button == "right" ? "rightclick" : "click", at, window, element);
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
