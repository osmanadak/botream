using System.Diagnostics;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Input;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Expressions;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public sealed class KeySequenceTests
{
    [Fact]
    public void Parses_text_keys_and_combinations()
    {
        var tokens = KeySequence.Parse("ab[ENTER][ctrl+shift+s][[x");
        Assert.Equal(4, tokens.Count);
        Assert.Equal("ab", tokens[0].Text);
        Assert.Equal("ENTER", tokens[1].Key);
        Assert.Equal("S", tokens[2].Key);
        Assert.Equal(["CTRL", "SHIFT"], tokens[2].Modifiers);
        Assert.Equal("[x", tokens[3].Text);
    }

    [Theory]
    [InlineData("[NOPE]")]
    [InlineData("[ENTER")]
    [InlineData("[CTRL+]")]
    public void Rejects_invalid_sequences(string keys) => Assert.Throws<FormatException>(() => KeySequence.Parse(keys));
}

/// <summary>Desktop tests share the one interactive desktop, so they never run in parallel with anything.</summary>
[CollectionDefinition("Desktop", DisableParallelization = true)]
public sealed class DesktopCollection;

/// <summary>
/// Drives real Notepad windows through FlaUI. Opt-in (BOTREAM_TEST_DESKTOP=1) because it opens
/// windows and sends keystrokes to the interactive desktop. Every test opens its own windows and
/// addresses them through pinned window variables, so windows of other tests cannot interfere.
/// </summary>
[Collection("Desktop")]
public sealed class DesktopAutomationTests : IDisposable
{
    private static readonly bool Enabled = Environment.GetEnvironmentVariable("BOTREAM_TEST_DESKTOP") == "1";
    private readonly List<int> _processes = [];

    public void Dispose()
    {
        foreach (var id in _processes)
        {
            try
            {
                using var process = Process.GetProcessById(id);
                process.Kill();
                process.WaitForExit(5000);
            }
            catch (ArgumentException)
            {
                // Already gone.
            }
        }
    }

    /// <summary>Kills the windows' processes on dispose.</summary>
    private void Track(TaskExecutionContext context, params string[] windowVariables)
    {
        foreach (var name in windowVariables)
        {
            if (context.HasVariable(name) && context.GetVariable(name) is Dictionary<string, object?> window)
            {
                _processes.Add((int)(decimal)window["ProcessId"]!);
            }
        }
    }

    [Fact]
    public async Task Types_reads_and_manages_a_notepad_window()
    {
        if (!Enabled) return;
        var factory = new FlaUiDesktopAutomationFactory();
        var engine = CreateEngine(new WindowExecutor(factory), new DesktopExecutor(factory), new SendKeysExecutor(factory));
        const string np = "$np$";
        var (result, context, log) = await RunAsync(
        [
            Cmd("window", P("action", "open"), P("path", "notepad.exe"), P("output", "np")),
            Cmd("window", P("action", "restore"), P("window", np)),
            Cmd("window", P("action", "resize"), P("window", np), P("width", "640"), P("height", "480")),
            Cmd("window", P("action", "getproperty"), P("window", np), P("property", "Width"), P("output", "width")),
            Cmd("sendkeys", P("window", np), P("keys", "Hello[ENTER]World [[1]")),
            Cmd("desktop", P("action", "getproperty"), P("window", np), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "typed")),
            Cmd("desktop", P("action", "type"), P("window", np), P("by", "classname"), P("target", "Edit"), P("value", "Replaced")),
            Cmd("desktop", P("action", "getproperty"), P("window", np), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "replaced")),
            Cmd("desktop", P("action", "exists"), P("window", np), P("by", "automationid"), P("target", "does-not-exist"), P("output", "missing")),
            Cmd("window", P("action", "exists"), P("window", np), P("output", "exists")),
            Cmd("window", P("action", "list"), P("output", "windows")),
        ], engine: engine);
        Track(context, "np");

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal(640m, context.GetVariable("width"));
        Assert.Equal("Hello\r\nWorld [1]", context.GetVariable("typed"));
        Assert.Equal("Replaced", context.GetVariable("replaced"));
        Assert.Equal(false, context.GetVariable("missing"));
        Assert.Equal(true, context.GetVariable("exists"));
        Assert.NotEmpty((List<object?>)context.GetVariable("windows")!);
    }

    [Fact]
    public async Task Mouse_moves_to_screen_positions_and_reports_where_it_is()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var timeout = TimeSpan.FromSeconds(5);
        var (startX, startY) = await desktop.GetMousePositionAsync(null, timeout, CancellationToken.None);
        try
        {
            await desktop.MouseAsync(null, new MouseRequest(MouseAction.Move, 240, 180), timeout, CancellationToken.None);
            Assert.Equal((240, 180), await desktop.GetMousePositionAsync(null, timeout, CancellationToken.None));
            await Assert.ThrowsAsync<ArgumentException>(() => desktop.MouseAsync(null, new MouseRequest(MouseAction.Move), timeout, CancellationToken.None));
        }
        finally
        {
            await desktop.MouseAsync(null, new MouseRequest(MouseAction.Move, startX, startY), timeout, CancellationToken.None);
        }
    }

    [Fact]
    public async Task Saves_screenshots_as_picture_files()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var folder = Directory.CreateTempSubdirectory("botream-shot").FullName;
        try
        {
            var png = Path.Combine(folder, "sub", "area.png");
            await desktop.SaveScreenshotAsync(null, new ScreenArea(0, 0, 120, 80), png, TimeSpan.FromSeconds(5), CancellationToken.None);
            using (var image = System.Drawing.Image.FromFile(png))
            {
                Assert.Equal((120, 80), (image.Width, image.Height));
            }
            var jpg = Path.Combine(folder, "screen.jpg");
            await desktop.SaveScreenshotAsync(null, null, jpg, TimeSpan.FromSeconds(5), CancellationToken.None);
            Assert.True(new FileInfo(jpg).Length > 0);
            await Assert.ThrowsAsync<ArgumentException>(() => desktop.SaveScreenshotAsync(null, null, Path.Combine(folder, "x.gif"), TimeSpan.FromSeconds(5), CancellationToken.None));
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    [Fact]
    public async Task Captures_the_screen_and_an_area_of_it()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var screen = await desktop.CaptureScreenAsync(null, null, TimeSpan.Zero, CancellationToken.None);
        var area = await desktop.CaptureScreenAsync(null, new ScreenArea(0, 0, 120, 80), TimeSpan.Zero, CancellationToken.None);

        Assert.True(screen.Width > 120 && screen.Height > 80);
        Assert.Equal((120, 80), (area.Width, area.Height));
    }

    private sealed class MarkRecorder : IScreenHighlighter
    {
        public List<(ScreenArea Area, HighlightStyle Style)> Marks { get; } = [];

        public IDisposable Show(ScreenArea screenArea, HighlightStyle style = HighlightStyle.Watch)
        {
            lock (Marks) Marks.Add((screenArea, style));
            return new Removal();
        }

        private sealed class Removal : IDisposable
        {
            public void Dispose()
            {
            }
        }
    }

    [Fact]
    public async Task Actions_show_the_element_and_move_the_pointer_there()
    {
        if (!Enabled) return;
        var marks = new MarkRecorder();
        using var desktop = new FlaUiDesktopAutomation(marks);
        var info = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), CancellationToken.None);
        _processes.Add(info.ProcessId);
        var window = new WindowQuery(null, null, info.Handle);
        FlaUI.Core.Input.Mouse.Position = new System.Drawing.Point(info.X + 5, info.Y + 5);

        // Focus works through UI Automation without the mouse: the pointer still goes to the element.
        await desktop.ElementActionAsync(new ElementQuery(window, ElementLocator.AutomationId, "15"), ElementAction.Focus, null, TimeSpan.FromSeconds(5), CancellationToken.None);
        var (area, style) = Assert.Single(marks.Marks);
        Assert.Equal(HighlightStyle.Action, style);
        var pointer = FlaUI.Core.Input.Mouse.Position;
        Assert.InRange(pointer.X, area.X, area.X + area.Width);
        Assert.InRange(pointer.Y, area.Y, area.Y + area.Height);

        // Keys: the element they go to; a mouse click at a position: a small frame around it.
        await desktop.SendKeysAsync(window, KeySequence.Parse("x"), TimeSpan.Zero, true, TimeSpan.FromSeconds(5), CancellationToken.None);
        await desktop.MouseAsync(window, new MouseRequest(MouseAction.Move, 40, 60), TimeSpan.FromSeconds(5), CancellationToken.None);
        Assert.Equal(3, marks.Marks.Count);
        Assert.Equal(new ScreenArea(info.X + 40 - 12, info.Y + 60 - 12, 24, 24), marks.Marks[2].Area);
    }

    [Fact]
    public async Task Screen_change_notices_typing_in_a_window()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var info = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), CancellationToken.None);
        _processes.Add(info.ProcessId);
        var window = new WindowQuery(null, null, info.Handle);

        await Task.Delay(500);
        var before = await desktop.CaptureScreenAsync(window, null, TimeSpan.FromSeconds(5), CancellationToken.None);
        await desktop.SendKeysAsync(window, KeySequence.Parse("Screen change"), TimeSpan.Zero, true, TimeSpan.FromSeconds(5), CancellationToken.None);
        await Task.Delay(300);
        var after = await desktop.CaptureScreenAsync(window, null, TimeSpan.FromSeconds(5), CancellationToken.None);

        Assert.True(after.DifferenceFrom(before) > 0);
    }

    [Fact]
    public async Task Window_variables_pin_separate_instances_of_the_same_app()
    {
        if (!Enabled) return;
        var factory = new FlaUiDesktopAutomationFactory();
        var engine = CreateEngine(new WindowExecutor(factory), new DesktopExecutor(factory), new SendKeysExecutor(factory));
        var (result, context, log) = await RunAsync(
        [
            Cmd("window", P("action", "open"), P("path", "notepad.exe"), P("output", "first")),
            Cmd("window", P("action", "open"), P("path", "notepad.exe"), P("output", "second")),
            // Both windows match "*Notepad"; the variables still address one each.
            Cmd("desktop", P("action", "type"), P("window", "$first$"), P("by", "classname"), P("target", "Edit"), P("value", "one")),
            Cmd("desktop", P("action", "type"), P("window", "$second$"), P("by", "classname"), P("target", "Edit"), P("value", "two")),
            Cmd("desktop", P("action", "getproperty"), P("window", "$first$"), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "a")),
            Cmd("desktop", P("action", "getproperty"), P("window", "$second$"), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "b")),
            Cmd("window", P("action", "attach"), P("title", "*Notepad"), P("output", "attached")),
        ], engine: engine);

        Track(context, "first", "second");
        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        var first = (Dictionary<string, object?>)context.GetVariable("first")!;
        var second = (Dictionary<string, object?>)context.GetVariable("second")!;
        Assert.Equal("one", context.GetVariable("a"));
        Assert.Equal("two", context.GetVariable("b"));
        Assert.NotEqual(first["Handle"], second["Handle"]);
        Assert.NotEqual(0m, ((Dictionary<string, object?>)context.GetVariable("attached")!)["Handle"]);

        using (var process = Process.GetProcessById((int)(decimal)first["ProcessId"]!))
        {
            process.Kill();
            process.WaitForExit(5000);
        }
        var (closed, _, _) = await RunAsync(
        [
            Cmd("input", P("name", "w"), P("type", "record")),
            Cmd("desktop", P("action", "click"), P("window", "$w$"), P("by", "classname"), P("target", "Edit")),
        ], new Dictionary<string, object?> { ["w"] = first }, engine);
        Assert.Contains("has been closed", closed.Error!.Message);
    }

    [Fact]
    public async Task Inspector_produces_locators_that_find_the_element_again()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var window = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
        _processes.Add(window.ProcessId);
        using var automation = new FlaUI.UIA3.UIA3Automation();
        var root = automation.FromHandle(new IntPtr(window.Handle));
        var edit = root.FindFirstDescendant(cf => cf.ByClassName("Edit"))!;
        var menu = root.FindFirstDescendant(cf => cf.ByControlType(FlaUI.Core.Definitions.ControlType.MenuItem))!;
        var bounds = edit.BoundingRectangle;
        var center = new System.Drawing.Point(bounds.X + bounds.Width / 2, bounds.Y + bounds.Height / 2);

        using var inspector = new DesktopElementInspector();
        var picked = inspector.ElementAt(center.X, center.Y);
        Assert.NotNull(picked);
        var inspected = inspector.Inspect(picked!);
        Assert.Equal("Edit", inspected.ClassName);
        Assert.Equal("notepad", inspected.Window.ProcessName, ignoreCase: true);
        Assert.EndsWith("notepad.exe", inspected.Window.Path, StringComparison.OrdinalIgnoreCase);
        // Every locator is offered: the recommended one first, the XPath always.
        Assert.Equal((inspected.By, inspected.Target), (inspected.Candidates[0].By, inspected.Candidates[0].Target));
        Assert.Contains(inspected.Candidates, candidate => candidate.By == "classname" && candidate.Target == "Edit");
        Assert.Contains(inspected.Candidates, candidate => candidate.By == "xpath" && candidate.Unique);

        // The recommended locator works with the desktop command.
        var factory = new FlaUiDesktopAutomationFactory();
        var (result, context, log) = await RunAsync(
        [
            Cmd("input", P("name", "w"), P("type", "record")),
            Cmd("desktop", P("action", "type"), P("window", "$w$"), P("by", inspected.By), P("target", inspected.Target), P("value", "picked")),
            Cmd("desktop", P("action", "getproperty"), P("window", "$w$"), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "text")),
        ], new Dictionary<string, object?> { ["w"] = new Dictionary<string, object?> { ["Kind"] = "window", ["Handle"] = (decimal)window.Handle } },
            CreateEngine(new DesktopExecutor(factory)));
        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("picked", context.GetVariable("text"));

        // XPaths from the window find the same elements.
        foreach (var element in new[] { edit, menu })
        {
            var xpath = inspector.XPathTo(element);
            Assert.StartsWith("/", xpath);
            Assert.True(root.FindFirstByXPath(xpath)?.Equals(element), $"{xpath} did not find the element");
        }
    }

    [Fact]
    public async Task Object_properties_find_the_element_with_the_xpath_the_editor_builds()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var window = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
        _processes.Add(window.ProcessId);
        using var automation = new FlaUI.UIA3.UIA3Automation();
        var root = automation.FromHandle(new IntPtr(window.Handle));
        var edit = root.FindFirstDescendant(cf => cf.ByClassName("Edit"))!;

        using var inspector = new DesktopElementInspector();
        var inspected = inspector.Inspect(edit);
        Assert.Contains(inspected.Properties, property => property.Name == "controltype" && property.Use);
        Assert.Contains(inspected.Properties, property => property.Name == "classname" && property.Value == "Edit");
        Assert.Contains(inspected.Properties, property => property.Name == "index");
        Assert.False(inspected.WindowBounds.IsEmpty);

        // The forms desktopPropertiesToLocator (@botream/shared) produces: wildcards and an index.
        var type = inspected.ControlType;
        Assert.True(root.FindFirstByXPath($"//{type}[@ClassName=\"Edit\"]")?.Equals(edit));
        Assert.True(root.FindFirstByXPath($"//{type}[starts-with(@ClassName, \"Ed\") and substring(@ClassName, string-length(@ClassName) - 1)=\"it\"]")?.Equals(edit));
        Assert.True(root.FindFirstByXPath($"(//{type}[contains(@ClassName, \"di\")])[1]")?.Equals(edit));

        var screenshot = ElementScreenshot.Take(inspected.WindowBounds, inspected.Bounds);
        Assert.NotNull(screenshot);
        Assert.StartsWith("data:image/jpeg;base64,", screenshot!.DataUrl);
        Assert.True(screenshot.Highlight.Width > 0 && screenshot.Highlight.Right <= screenshot.Width);
    }

    [Fact]
    public async Task Element_actions_bring_their_window_to_the_front()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var first = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
        _processes.Add(first.ProcessId);
        var second = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
        _processes.Add(second.ProcessId);
        await desktop.WindowActionAsync(new WindowQuery(null, null, second.Handle), WindowAction.Activate, TimeSpan.FromSeconds(5), default);
        Assert.Equal((nint)second.Handle, Botream.Agent.Core.Interop.Foreground.Current());

        // Typing into the first window (behind the second, then minimized) brings it back to the front.
        await desktop.WindowActionAsync(new WindowQuery(null, null, first.Handle), WindowAction.Minimize, TimeSpan.FromSeconds(5), default);
        var edit = new ElementQuery(new WindowQuery(null, null, first.Handle), ElementLocator.ClassName, "Edit");
        await desktop.ElementActionAsync(edit, ElementAction.Type, "in front", TimeSpan.FromSeconds(5), default);
        Assert.Equal((nint)first.Handle, Botream.Agent.Core.Interop.Foreground.Current());
        Assert.Equal("in front", await desktop.GetElementPropertyAsync(edit, "value", TimeSpan.FromSeconds(5), default));
    }

    [Fact]
    public async Task Web_actions_bring_a_visible_browser_to_the_front()
    {
        if (!Enabled) return;
        var page = Path.Combine(Path.GetTempPath(), $"botream-front-{Guid.NewGuid():N}.html");
        File.WriteAllText(page, "<html><head><title>Botream front test</title></head><body><button id='b' onclick=\"this.textContent='done'\">Go</button></body></html>");
        await using var web = new Botream.Agent.Automation.Web.PlaywrightWebAutomation(new Botream.Agent.Automation.Web.WebAutomationOptions { ShowActions = false });
        try
        {
            await web.OpenAsync(new Uri(page).AbsoluteUri, BrowserKind.Default, headless: false, default);
            using var desktop = new FlaUiDesktopAutomation();
            var notepad = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
            _processes.Add(notepad.ProcessId);
            await desktop.WindowActionAsync(new WindowQuery(null, null, notepad.Handle), WindowAction.Activate, TimeSpan.FromSeconds(5), default);

            await web.ClickAsync("#b", WebClickKind.Single, TimeSpan.FromSeconds(5), default);
            var front = desktop.ListWindowsAsync(default).Result.First(window => window.Handle == Botream.Agent.Core.Interop.Foreground.Current());
            Assert.StartsWith("Botream front test", front.Title);
        }
        finally
        {
            await web.CloseAsync(default);
            File.Delete(page);
        }
    }

    [Fact]
    public async Task Self_healing_candidates_carry_properties_and_an_xpath_that_finds_them()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var window = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
        _processes.Add(window.ProcessId);
        var query = new WindowQuery(null, null, window.Handle);

        // Notepad's text area is a Document control with the class name Edit.
        var all = await desktop.FindCandidatesAsync(query, null, DesktopTechnology.Auto, TimeSpan.FromSeconds(5), default);
        var type = Assert.Single(all, candidate => candidate.Properties.GetValueOrDefault("classname") == "Edit").Properties["controltype"];
        var candidates = await desktop.FindCandidatesAsync(query, type, DesktopTechnology.Auto, TimeSpan.FromSeconds(5), default);
        var edit = Assert.Single(candidates);
        Assert.Equal("15", edit.Properties["automationid"]);
        Assert.Equal($"(//{type})[1]", edit.Locator);
        Assert.True(await desktop.ElementExistsAsync(new ElementQuery(query, ElementLocator.XPath, edit.Locator), TimeSpan.Zero, default));
        Assert.Contains(all, candidate => candidate.Properties.GetValueOrDefault("name") == "Close" && candidate.Properties["controltype"] == "Button");
    }

    [Fact]
    public async Task Elements_are_found_with_uia2_and_auto_as_with_uia3()
    {
        if (!Enabled) return;
        using var desktop = new FlaUiDesktopAutomation();
        var window = await desktop.LaunchAsync("notepad.exe", null, null, TimeSpan.FromSeconds(10), default);
        _processes.Add(window.ProcessId);
        var query = new WindowQuery(null, null, window.Handle);

        foreach (var technology in new[] { DesktopTechnology.Uia2, DesktopTechnology.Auto, DesktopTechnology.Uia3 })
        {
            var edit = new ElementQuery(query, ElementLocator.ClassName, "Edit") { Technology = technology };
            Assert.True(await desktop.ElementExistsAsync(edit, TimeSpan.FromSeconds(5), default), $"{technology} did not find the Edit");
            await desktop.ElementActionAsync(edit, ElementAction.Type, $"typed with {technology}", TimeSpan.FromSeconds(5), default);
            Assert.Equal("Edit", await desktop.GetElementPropertyAsync(edit, "classname", TimeSpan.FromSeconds(5), default));
            // UIA2 shows Notepad's document without the Value pattern, so the text is read through UIA3.
            Assert.Equal($"typed with {technology}", await desktop.GetElementPropertyAsync(edit with { Technology = DesktopTechnology.Uia3 }, "value", TimeSpan.FromSeconds(5), default));
            Assert.False(await desktop.ElementExistsAsync(new ElementQuery(query, ElementLocator.Name, "No such element") { Technology = technology }, TimeSpan.Zero, default));
        }
        var uia2Candidates = await desktop.FindCandidatesAsync(query, null, DesktopTechnology.Uia2, TimeSpan.FromSeconds(5), default);
        Assert.Contains(uia2Candidates, candidate => candidate.Properties.GetValueOrDefault("classname") == "Edit");

        // The command's --technology reaches the lookup; the UIA2 inspector names the tree it read.
        var factory = new FlaUiDesktopAutomationFactory();
        var (result, context, log) = await RunAsync(
        [
            Cmd("input", P("name", "w"), P("type", "record")),
            Cmd("desktop", P("action", "type"), P("window", "$w$"), P("by", "classname"), P("target", "Edit"), P("value", "uia2 command"), P("technology", "uia2")),
            Cmd("desktop", P("action", "getproperty"), P("window", "$w$"), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "text"), P("technology", "UIA3")),
            Cmd("desktop", P("action", "getproperty"), P("window", "$w$"), P("by", "classname"), P("target", "Edit"), P("property", "classname"), P("output", "class"), P("technology", "UIA2")),
        ], new Dictionary<string, object?> { ["w"] = new Dictionary<string, object?> { ["Kind"] = "window", ["Handle"] = (decimal)window.Handle } },
            CreateEngine(new DesktopExecutor(factory)));
        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("uia2 command", context.GetVariable("text"));
        Assert.Equal("Edit", context.GetVariable("class"));

        using var automation = new FlaUI.UIA3.UIA3Automation();
        var bounds = automation.FromHandle(new IntPtr(window.Handle)).FindFirstDescendant(cf => cf.ByClassName("Edit"))!.BoundingRectangle;
        using var inspector = new DesktopElementInspector(DesktopTechnology.Uia2);
        var picked = inspector.ElementAt(bounds.X + bounds.Width / 2, bounds.Y + bounds.Height / 2);
        Assert.NotNull(picked);
        var inspected = inspector.Inspect(picked!);
        Assert.Equal("uia2", inspected.Technology);
        Assert.Equal("Edit", inspected.ClassName);
        var xpath = inspected.Candidates.First(candidate => candidate.By == "xpath").Target;
        Assert.True(await desktop.ElementExistsAsync(new ElementQuery(query, ElementLocator.XPath, xpath) { Technology = DesktopTechnology.Uia2 }, TimeSpan.Zero, default), xpath);
        using var auto = new DesktopElementInspector();
        Assert.Equal("uia3", auto.Inspect(auto.ElementAt(bounds.X + bounds.Width / 2, bounds.Y + bounds.Height / 2)!).Technology);
    }

    [Fact]
    public async Task Window_conditions_wait_for_appear_and_close()
    {
        if (!Enabled) return;
        using var probe = new FlaUiDesktopAutomation();
        var evaluator = new ConditionEvaluator(probe);
        var context = new TaskExecutionContext(new CollectingSink(), null);
        Dictionary<string, string> Condition(string type, string window, string timeout = "10") =>
            new() { ["type"] = type, ["window"] = window, ["timeout"] = timeout };

        // A uniquely named file gives a window title no other window can have.
        var file = Path.Combine(Path.GetTempPath(), $"botream-cond-{Guid.NewGuid():N}.txt");
        File.WriteAllText(file, "x");
        using var notepad = Process.Start("notepad.exe", file);
        _processes.Add(notepad.Id);
        // Notepad hides ".txt" when Explorer hides known extensions, so match without it.
        var title = Path.GetFileNameWithoutExtension(file) + "*";

        Assert.True(await evaluator.EvaluateAsync(Condition("windowexists", title), context, default));
        Assert.False(await evaluator.EvaluateAsync(Condition("windowexists", "No such window 42*", "0"), context, default));

        notepad.Kill();
        Assert.True(await evaluator.EvaluateAsync(Condition("windownotexists", title), context, default));
        File.Delete(file);
    }
}
