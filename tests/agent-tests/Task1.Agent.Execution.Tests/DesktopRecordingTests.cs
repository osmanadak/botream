using Task1.Agent.Automation.Desktop;
using Task1.Agent.Automation.Web;
using Task1.Agent.Core.Input;
using Task1.Agent.Hosting;

namespace Task1.Agent.Execution.Tests;

public sealed class DesktopRecordingTests
{
    private static readonly RecordedWindow Notepad = new("Untitled - Notepad", @"C:\Windows\notepad.exe", "notepad");
    private static readonly RecordedWindow Calculator = new("Calculator", null, "ApplicationFrameHost");

    [Fact]
    public void Clicks_double_clicks_and_typed_keys_become_steps_in_order()
    {
        var timeline = new DesktopRecordingTimeline(TimeSpan.FromMilliseconds(500));
        var recorded = new List<string>();
        timeline.Recorded += step => recorded.Add(step.Action);

        timeline.AddClick(1000, 10, 10, "left", Notepad, new { name = "File" });
        // A second press at the same place soon after: a double click (the element is not read again).
        Assert.True(timeline.IsDoubleClick(1200, 12, 11, "left"));
        timeline.AddClick(1200, 12, 11, "left", Notepad, null);
        // Too late or too far away: a click of its own.
        Assert.False(timeline.IsDoubleClick(2000, 12, 11, "left"));
        timeline.AddClick(2000, 50, 50, "right", Notepad, new { name = "Edit" });

        timeline.AddKeys(3000, Notepad, "Hello", secret: false);
        timeline.AddKeys(3100, Notepad, "[[1]", secret: false);
        timeline.AddKeys(3200, Notepad, "[ENTER]", secret: false);
        // Another window ends the keys of the first one.
        timeline.AddKeys(4000, Calculator, "12+30=", secret: false);
        // A password field: the keys are not kept.
        timeline.AddKeys(5000, Notepad, "s3cret", secret: true);
        timeline.AddClick(6000, 70, 70, "left", Notepad, new { name = "Save" });

        var steps = timeline.Finish();
        Assert.Equal(["doubleclick", "rightclick", "keys", "keys", "keys", "click"], steps.Select(step => step.Action));
        Assert.Equal("Hello[[1][ENTER]", steps[2].Keys);
        Assert.Equal(3000, steps[2].At);
        Assert.Equal(Calculator, steps[3].Window);
        Assert.True(steps[4].Secret);
        Assert.Null(steps[4].Keys);
        Assert.Equal(6, timeline.Count);
        Assert.Contains("doubleclick", recorded);
    }

    [Fact]
    public void Keys_at_the_end_are_part_of_the_recording()
    {
        var timeline = new DesktopRecordingTimeline(TimeSpan.FromMilliseconds(500));
        timeline.AddKeys(1, Notepad, "abc", secret: false);
        Assert.Equal(1, timeline.Count);
        var step = Assert.Single(timeline.Finish());
        Assert.Equal("abc", step.Keys);

        var payload = step.ToPayload();
        Assert.Equal("desktop", payload["source"]);
        Assert.Equal("keys", payload["action"]);
        Assert.Equal("abc", payload["keys"]);
        Assert.False(payload.ContainsKey("desktopElement"));
        Assert.False(payload.ContainsKey("secret"));
    }

    [Fact]
    public void Key_presses_are_written_as_sendkeys_text()
    {
        var none = new KeyModifiers(false, false, false, false);
        Assert.Equal("a", KeyboardText.Text(0x41, none, "a"));
        Assert.Equal("Ş", KeyboardText.Text(0xBA, none with { Shift = true }, "Ş"));
        Assert.Equal("[[", KeyboardText.Text(0xDB, none, "["));
        Assert.Equal(" ", KeyboardText.Text(0x20, none, " "));
        // Enter, Tab and Backspace type control characters: they are written as keys.
        Assert.Equal("[ENTER]", KeyboardText.Text(0x0D, none, "\r"));
        Assert.Equal("[SHIFT+TAB]", KeyboardText.Text(0x09, none with { Shift = true }, "\t"));
        Assert.Equal("[BACKSPACE]", KeyboardText.Text(0x08, none, "\b"));
        Assert.Equal("[F5]", KeyboardText.Text(0x74, none, null));
        Assert.Equal("[DOWN]", KeyboardText.Text(0x28, none, null));
        Assert.Equal("[CTRL+S]", KeyboardText.Text(0x53, none with { Ctrl = true }, "\u0013"));
        Assert.Equal("[CTRL+SHIFT+N]", KeyboardText.Text(0x4E, none with { Ctrl = true, Shift = true }, null));
        Assert.Equal("[ALT+F4]", KeyboardText.Text(0x73, none with { Alt = true }, null));
        Assert.Equal("[WIN+E]", KeyboardText.Text(0x45, none with { Win = true }, "e"));
        // AltGr (Ctrl+Alt) types characters: Turkish Q layout, AltGr+Q is @; a Ctrl+Alt shortcut types none.
        Assert.Equal("@", KeyboardText.Text(0x51, none with { Ctrl = true, Alt = true }, "@"));
        Assert.Equal("[[", KeyboardText.Text(0x38, none with { Ctrl = true, Alt = true }, "["));
        Assert.Equal("[CTRL+ALT+S]", KeyboardText.Text(0x53, none with { Ctrl = true, Alt = true }, null));
        // The layout of this thread types a for the A key, and the call leaves the keyboard state alone.
        // (Case aside: Caps Lock may be on where the tests run.)
        Assert.Equal("a", KeyboardText.Character(0x41, 0x1E, none, 0)?.ToLowerInvariant());
        Assert.Equal("a", KeyboardText.Character(0x41, 0x1E, none with { Shift = true }, 0)?.ToLowerInvariant());
        Assert.Null(KeyboardText.Character(0x70, 0x3B, none, 0)); // F1 types nothing
        // Modifiers alone type nothing.
        Assert.Null(KeyboardText.Text(0x10, none with { Shift = true }, null));
        Assert.Null(KeyboardText.Text(0xA2, none with { Ctrl = true }, null));
    }

    [Fact]
    public void Browser_programs_are_told_apart_by_their_user_agent()
    {
        Assert.Equal("msedge", WebCaptureBridge.BrowserProcess("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/128.0 Safari/537.36 Edg/128.0"));
        Assert.Equal("chrome", WebCaptureBridge.BrowserProcess("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/128.0 Safari/537.36"));
        Assert.Equal("opera", WebCaptureBridge.BrowserProcess("Mozilla/5.0 Chrome/128.0 Safari/537.36 OPR/113.0"));
        Assert.Equal("chrome", WebCaptureBridge.BrowserProcess(null));
    }

    [Fact]
    public void Keys_are_named_as_playwright_presses_them()
    {
        string Key(string keys) => PlaywrightWebAutomation.PlaywrightKey(KeySequence.Parse(keys).Single());
        Assert.Equal("Enter", Key("[ENTER]"));
        Assert.Equal("Shift+Tab", Key("[SHIFT+TAB]"));
        Assert.Equal("Control+KeyA", Key("[CTRL+A]"));
        Assert.Equal("Control+Shift+Digit1", Key("[CTRL+SHIFT+1]"));
        Assert.Equal("ArrowDown", Key("[DOWN]"));
        Assert.Equal("Escape", Key("[ESC]"));
        Assert.Equal("F5", Key("[F5]"));
        Assert.Equal("Meta+KeyE", Key("[WIN+E]"));
    }
}
