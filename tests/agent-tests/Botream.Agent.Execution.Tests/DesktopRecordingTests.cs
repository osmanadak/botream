using Botream.Agent.Automation.Desktop;
using Botream.Agent.Automation.Web;
using Botream.Agent.Core.Input;
using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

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
    public void Click_steps_carry_their_screenshot_and_a_drag_drops_it()
    {
        var timeline = new DesktopRecordingTimeline(TimeSpan.FromMilliseconds(500));
        var picture = new { image = "data:image/jpeg;base64,AAAA", width = 10, height = 10, highlight = new { x = 1, y = 1, width = 2, height = 2 } };

        timeline.AddClick(1000, 10, 10, "left", Notepad, new { name = "File" }, picture);
        // The double click keeps the picture of its first click.
        timeline.AddClick(1200, 11, 10, "left", Notepad, null);
        timeline.AddClick(3000, 200, 100, "left", Notepad, new { name = "Row 1" }, picture);
        Assert.True(timeline.CompleteDrag(500, 400, new WindowBounds(0, 0, 800, 600)));
        timeline.AddKeys(4000, Notepad, "x", secret: false);

        var steps = timeline.Finish();
        Assert.Equal(["doubleclick", "drag", "keys"], steps.Select(step => step.Action));
        Assert.Same(picture, steps[0].ToPayload()["screenshot"]);
        Assert.False(steps[1].ToPayload().ContainsKey("screenshot"));
        Assert.False(steps[2].ToPayload().ContainsKey("screenshot"));
    }

    [Fact]
    public void A_recording_too_large_for_one_message_loses_the_pictures_of_its_last_steps()
    {
        var big = "data:image/jpeg;base64," + new string('A', 400);
        var browser = System.Text.Json.JsonSerializer.SerializeToElement(new { action = "click", screenshot = new { image = big } });
        var desktop = new Dictionary<string, object?> { ["action"] = "click", ["source"] = "desktop", ["screenshot"] = new { image = big } };
        var keys = new Dictionary<string, object?> { ["action"] = "keys", ["keys"] = "x" };
        List<object> steps = [browser, desktop, keys];

        Assert.Equal(0, AgentConnection.WithoutPicturesToFit(steps, maxBytes: 10_000));
        Assert.Equal(1, AgentConnection.WithoutPicturesToFit(steps, maxBytes: 700));
        Assert.True(((System.Text.Json.JsonElement)steps[0]).TryGetProperty("screenshot", out _));
        Assert.False(((Dictionary<string, object?>)steps[1]).ContainsKey("screenshot"));
        Assert.Equal("desktop", ((Dictionary<string, object?>)steps[1])["source"]);

        Assert.Equal(1, AgentConnection.WithoutPicturesToFit(steps, maxBytes: 200));
        Assert.False(((System.Text.Json.JsonElement)steps[0]).TryGetProperty("screenshot", out _));
        Assert.Equal("click", ((System.Text.Json.JsonElement)steps[0]).GetProperty("action").GetString());
    }

    [Fact]
    public void Wheel_turns_and_drags_are_recorded_at_window_positions()
    {
        var timeline = new DesktopRecordingTimeline(TimeSpan.FromMilliseconds(500));
        var bounds = new WindowBounds(100, 50, 800, 600);

        // Turns at the same place soon after each other are one step; a pause or another place starts a new one.
        timeline.AddScroll(1000, 400, 300, -1, Notepad, bounds);
        timeline.AddScroll(1100, 402, 305, -1, Notepad, bounds);
        timeline.AddScroll(1200, 401, 301, -0.5, Notepad, bounds);
        timeline.AddScroll(5000, 401, 301, 2, Notepad, bounds);

        // A press that moved before the release is a drag; one that did not stays a click.
        timeline.AddClick(6000, 200, 100, "left", Notepad, new { name = "Row 1" });
        Assert.True(timeline.CompleteDrag(500, 400, bounds));
        timeline.AddClick(7000, 300, 300, "left", Notepad, new { name = "OK" });
        Assert.False(timeline.CompleteDrag(302, 301, bounds));
        // A press that was not recorded (another program): its release changes nothing.
        timeline.ForgetPress();
        Assert.False(timeline.CompleteDrag(700, 700, bounds));

        var steps = timeline.Finish();
        Assert.Equal(["scroll", "scroll", "drag", "click"], steps.Select(step => step.Action));
        Assert.Equal(new MouseGesture(300, 250, Amount: -2.5), steps[0].Mouse);
        Assert.Equal(2, steps[1].Mouse!.Amount);
        Assert.Equal(new MouseGesture(100, 50, 400, 350), steps[2].Mouse);
        Assert.Null(steps[2].DesktopElement);
        Assert.Null(steps[3].Mouse);

        var payload = steps[2].ToPayload();
        Assert.Equal((100, 50, 400, 350), ((int)payload["x"]!, (int)payload["y"]!, (int)payload["tox"]!, (int)payload["toy"]!));
        Assert.Equal(-2.5, steps[0].ToPayload()["amount"]);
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
