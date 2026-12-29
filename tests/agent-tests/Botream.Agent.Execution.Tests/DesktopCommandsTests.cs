using Botream.Agent.Core.Input;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>
/// The window/desktop/sendkeys executors against a recording fake: what reaches UI Automation
/// for each DSL form, without touching the real desktop (see DesktopAutomationTests for that).
/// </summary>
public class DesktopCommandsTests
{
    internal sealed class FakeDesktop : IDesktopAutomation, IDesktopAutomationFactory
    {
        public static readonly WindowInfo Window = new("Invoices - Notepad", @"C:\Windows\notepad.exe", 4242, 10, 20, 800, 600, false, true, 0x1234);

        public List<string> Calls { get; } = [];

        public WindowQuery? LastWindow { get; private set; }

        public ElementQuery? LastElement { get; private set; }

        public IDesktopAutomation Create() => this;

        public void Dispose() => Calls.Add("dispose");

        public Task<bool> WaitForWindowStateAsync(WindowQuery window, bool shouldExist, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Record($"state {shouldExist}", window);
            return Task.FromResult(window.Title == "Invoices*");
        }

        public Task<WindowInfo> WaitForWindowAsync(WindowQuery window, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Record($"wait {timeout.TotalSeconds}", window);
            return Task.FromResult(Window);
        }

        public Task<WindowInfo> LaunchAsync(string path, string? arguments, string? title, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Calls.Add($"launch {path} {arguments} {title} {timeout.TotalSeconds}");
            return Task.FromResult(Window);
        }

        public Task WindowActionAsync(WindowQuery window, WindowAction action, TimeSpan timeout, CancellationToken cancellationToken) =>
            Done($"window {action} {timeout.TotalSeconds}", window);

        public Task ResizeWindowAsync(WindowQuery window, int width, int height, TimeSpan timeout, CancellationToken cancellationToken) =>
            Done($"resize {width}x{height}", window);

        public Task MoveWindowAsync(WindowQuery window, int x, int y, TimeSpan timeout, CancellationToken cancellationToken) =>
            Done($"move {x},{y}", window);

        public Task<IReadOnlyList<WindowInfo>> ListWindowsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<WindowInfo>>([Window, Window with { Title = "Calculator", Handle = 7 }]);

        /// <summary>Targets that are not in the window: actions on them time out, existence checks say no.</summary>
        public HashSet<string> Missing { get; } = [];

        /// <summary>Targets that exist besides "Save" (for fallback locators).</summary>
        public HashSet<string> Present { get; } = [];

        public Task ElementActionAsync(ElementQuery element, ElementAction action, string? value, TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (Missing.Contains(element.Target)) throw new TimeoutException($"No element with {element.By} '{element.Target}'");
            LastElement = element;
            Calls.Add($"element {action} {value}");
            return Task.CompletedTask;
        }

        public ElementQuery? LastAnchor { get; private set; }

        public Task<ElementQuery> ResolveNearAsync(ElementQuery element, ElementQuery anchor, AnchorPosition position, TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (Missing.Contains(element.Target)) throw new TimeoutException($"No element with {element.By} '{element.Target}'");
            LastAnchor = anchor;
            Calls.Add($"near {anchor.By}:{anchor.Target} {position}");
            return Task.FromResult(element with { By = ElementLocator.XPath, Target = $"(//*[@Name=\"{element.Target}\"])[2]" });
        }

        public Task<string?> GetElementPropertyAsync(ElementQuery element, string property, TimeSpan timeout, CancellationToken cancellationToken)
        {
            LastElement = element;
            return Task.FromResult<string?>($"{property} of {element.Target}");
        }

        public Task SetElementPropertyAsync(ElementQuery element, string property, string value, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Calls.Add($"set {property}={value}");
            return Task.CompletedTask;
        }

        public Task<bool> ElementExistsAsync(ElementQuery element, TimeSpan timeout, CancellationToken cancellationToken) =>
            Task.FromResult(!Missing.Contains(element.Target) && (element.Target == "Save" || Present.Contains(element.Target)));

        /// <summary>What self-healing finds in the window.</summary>
        public List<ElementCandidate> Candidates { get; } = [];

        /// <summary>The tree the candidates are in; null: every tree has them.</summary>
        public DesktopTechnology? CandidatesIn { get; set; }

        /// <summary>The technologies candidates were asked for, in order.</summary>
        public List<DesktopTechnology> CandidateTechnologies { get; } = [];

        public Task<IReadOnlyList<ElementCandidate>> FindCandidatesAsync(WindowQuery window, string? controlType, DesktopTechnology technology, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Calls.Add($"candidates {controlType}");
            CandidateTechnologies.Add(technology);
            return Task.FromResult<IReadOnlyList<ElementCandidate>>(CandidatesIn is null || CandidatesIn == technology ? Candidates : []);
        }

        /// <summary>What the element looks like now, by target (for drift measurement); absent: not readable.</summary>
        public Dictionary<string, IReadOnlyDictionary<string, string>> Live { get; } = [];

        public Task<IReadOnlyDictionary<string, string>?> ReadElementPropertiesAsync(ElementQuery element, CancellationToken cancellationToken) =>
            Task.FromResult(Live.GetValueOrDefault(element.Target));

        public Task<IReadOnlyList<ElementInfo>> GetChildrenAsync(ElementQuery element, TimeSpan timeout, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<ElementInfo>>([new ElementInfo("OK", "okButton", "Button", "Button")]);

        public Task SendKeysAsync(WindowQuery window, IReadOnlyList<KeyToken> keys, TimeSpan interval, bool activate, TimeSpan timeout, CancellationToken cancellationToken) =>
            Done($"keys {keys.Count} {interval.TotalMilliseconds} {activate}", window);

        public Task<ScreenArea> ResolveScreenAreaAsync(WindowQuery? window, ScreenArea? area, TimeSpan timeout, CancellationToken cancellationToken) =>
            Task.FromResult(window is null
                ? area ?? new ScreenArea(0, 0, 1920, 1080)
                : new ScreenArea(Window.X + (area?.X ?? 0), Window.Y + (area?.Y ?? 0), area?.Width ?? Window.Width, area?.Height ?? Window.Height));

        public Task SaveScreenshotAsync(WindowQuery? window, ScreenArea? area, string path, TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (!path.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("Screenshots are saved as .png, .jpg or .bmp");
            LastArea = area;
            Calls.Add($"screenshot {window?.Title} {path}");
            return Task.CompletedTask;
        }

        public List<(WindowQuery? Window, MouseRequest Request)> Mouse { get; } = [];

        public Task MouseAsync(WindowQuery? window, MouseRequest request, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Mouse.Add((window, request));
            return Task.CompletedTask;
        }

        public Task<(int X, int Y)> GetMousePositionAsync(WindowQuery? window, TimeSpan timeout, CancellationToken cancellationToken) =>
            Task.FromResult(window is null ? (300, 200) : (30, 20));

        /// <summary>What the screen shows on each capture; the last one stays once the others are used up.</summary>
        public Queue<ScreenSnapshot> Screens { get; } = [];

        public ScreenArea? LastArea { get; private set; }

        public Task<ScreenSnapshot> CaptureScreenAsync(WindowQuery? window, ScreenArea? area, TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (window is not null) LastWindow = window;
            LastArea = area;
            return Task.FromResult(Screens.Count > 1 ? Screens.Dequeue() : Screens.Peek());
        }

        private Task Done(string call, WindowQuery window)
        {
            Record(call, window);
            return Task.CompletedTask;
        }

        private void Record(string call, WindowQuery window)
        {
            LastWindow = window;
            Calls.Add(call);
        }
    }

    private static async Task<(ExecutionResult Result, Context.TaskExecutionContext Context, FakeDesktop Desktop)> Run(params CommandNode[] commands) =>
        await Run(new FakeDesktop(), commands);

    private static async Task<(ExecutionResult Result, Context.TaskExecutionContext Context, FakeDesktop Desktop)> Run(FakeDesktop desktop, params CommandNode[] commands)
    {
        var engine = CreateEngine(
            new WindowExecutor(desktop), new DesktopExecutor(desktop), new SendKeysExecutor(desktop), new MouseExecutor(desktop), new ScreenshotExecutor(desktop));
        var (result, context, _) = await RunAsync(commands, engine: engine);
        return (result, context, desktop);
    }

    [Fact]
    public async Task A_missing_element_is_found_through_its_fallback_locators()
    {
        var desktop = new FakeDesktop();
        desktop.Missing.Add("btnSaveOld");
        desktop.Present.Add("Save document");
        var (result, context, _) = await Run(desktop,
            Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSaveOld"),
                P("fallback", "name=Nope || name=Save document || //Button[@Name=\"Save\"]")),
            Cmd("desktop", P("action", "exists"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSaveOld"), P("fallback", "name=Save"), P("output", "there")));

        Assert.Null(result.Error);
        Assert.Equal(new ElementQuery(new WindowQuery(null, "Invoices*"), ElementLocator.Name, "Save document"), desktop.LastElement);
        Assert.Equal(true, context.GetVariable("there"));
        var (_, _, log) = await RunAsync([Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSaveOld"), P("fallback", "name=Save"))],
            engine: CreateEngine(new DesktopExecutor(desktop)));
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Not found: element with automationid 'btnSaveOld'. Using the fallback element with name 'Save'"));

        // Without a fallback that exists, the original error stands.
        desktop.Missing.Add("Save document");
        var (failed, _, _) = await Run(desktop,
            Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSaveOld"), P("fallback", "name=Save document")));
        Assert.Contains("No element with AutomationId 'btnSaveOld'", failed.Error!.Message);
    }

    [Fact]
    public async Task An_anchor_picks_the_match_next_to_it()
    {
        var (result, _, desktop) = await Run(
            Cmd("desktop", P("action", "settext"), P("window", "Invoices*"), P("by", "classname"), P("target", "Edit"), P("value", "42"),
                P("anchor", "name=Amount"), P("anchorposition", "right")),
            Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "OK"), P("anchor", "//Text[@Name=\"Total\"]")));

        Assert.Null(result.Error);
        Assert.Equal(["near Name:Amount Right", "element Type 42", "near XPath://Text[@Name=\"Total\"] Near", "element Click "], desktop.Calls.Where(call => call != "dispose"));
        Assert.Equal(ElementLocator.XPath, desktop.LastElement!.By);
        Assert.Equal("(//*[@Name=\"OK\"])[2]", desktop.LastElement.Target);

        var (bad, _, _) = await Run(Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "OK"), P("anchor", "Amount")));
        Assert.Contains("is not a locator", bad.Error!.Message);
        var (badPosition, _, _) = await Run(Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "OK"), P("anchor", "name=A"), P("anchorposition", "under")));
        Assert.Contains("Unknown --anchorposition 'under'", badPosition.Error!.Message);
    }

    [Fact]
    public async Task Window_actions_reach_ui_automation()
    {
        var (result, context, desktop) = await Run(
            Cmd("window", P("action", "open"), P("path", "notepad.exe"), P("arguments", "a.txt"), P("output", "w")),
            Cmd("window", P("action", "activate"), P("window", "$w$")),
            Cmd("window", P("action", "maximize"), P("window", "$w$")),
            Cmd("window", P("action", "minimize"), P("window", "Invoices*")),
            Cmd("window", P("action", "restore"), P("window", "Invoices*"), P("timeout", "2")),
            Cmd("window", P("action", "resize"), P("window", "$w$"), P("width", "640"), P("height", "480")),
            Cmd("window", P("action", "move"), P("window", "$w$"), P("x", "5"), P("y", "6")),
            Cmd("window", P("action", "wait"), P("window", "$w$")),
            Cmd("window", P("action", "exists"), P("window", "Invoices*"), P("output", "exists")),
            Cmd("window", P("action", "getproperty"), P("window", "$w$"), P("property", "ProcessId"), P("output", "pid")),
            Cmd("window", P("action", "list"), P("output", "all")),
            Cmd("window", P("action", "attach"), P("title", "Invoices*"), P("output", "attached")),
            Cmd("window", P("action", "close"), P("window", "$attached$")));

        Assert.Null(result.Error);
        Assert.Equal(
            [
                "launch notepad.exe a.txt  30", "window Activate 5", "window Maximize 5", "window Minimize 5", "window Restore 2",
                "resize 640x480", "move 5,6", "wait 30", "state True", "wait 5", "wait 30", "window Close 5",
            ],
            desktop.Calls.Where(call => call != "dispose"));
        var window = (Dictionary<string, object?>)context.GetVariable("w")!;
        Assert.Equal("window", window["Kind"]);
        Assert.Equal((decimal)0x1234, window["Handle"]);
        Assert.Equal(new WindowQuery(@"C:\Windows\notepad.exe", "Invoices - Notepad", 0x1234), desktop.LastWindow); // variables carry the handle
        Assert.Equal(true, context.GetVariable("exists"));
        Assert.Equal(4242m, context.GetVariable("pid"));
        Assert.Equal(2, ((List<object?>)context.GetVariable("all")!).Count);
    }

    [Fact]
    public async Task Element_actions_and_properties()
    {
        var (result, context, desktop) = await Run(
            Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "Save")),
            Cmd("desktop", P("action", "type"), P("window", "Invoices*"), P("by", "automationid"), P("target", "edit"), P("value", "hello")),
            Cmd("desktop", P("action", "select"), P("window", "Invoices*"), P("by", "classname"), P("target", "Combo"), P("value", "B")),
            Cmd("desktop", P("action", "doubleclick"), P("window", "Invoices*"), P("by", "xpath"), P("target", "//Button")),
            Cmd("desktop", P("action", "rightclick"), P("window", "Invoices*"), P("by", "index"), P("target", "2")),
            Cmd("desktop", P("action", "check"), P("window", "Invoices*"), P("by", "name"), P("target", "Agree")),
            Cmd("desktop", P("action", "uncheck"), P("window", "Invoices*"), P("by", "name"), P("target", "Agree")),
            Cmd("desktop", P("action", "clear"), P("window", "Invoices*"), P("by", "name"), P("target", "Box")),
            Cmd("desktop", P("action", "hover"), P("window", "Invoices*"), P("by", "name"), P("target", "Box")),
            Cmd("desktop", P("action", "focus"), P("window", "Invoices*"), P("by", "name"), P("target", "Box")),
            Cmd("desktop", P("action", "expandcollapse"), P("window", "Invoices*"), P("by", "name"), P("target", "Tree")),
            Cmd("desktop", P("action", "scrollto"), P("window", "Invoices*"), P("by", "name"), P("target", "Row")),
            Cmd("desktop", P("action", "waitfor"), P("window", "Invoices*"), P("by", "name"), P("target", "Row")),
            Cmd("desktop", P("action", "setproperty"), P("window", "Invoices*"), P("by", "name"), P("target", "Box"), P("property", "value"), P("value", "42")),
            Cmd("desktop", P("action", "getproperty"), P("window", "Invoices*"), P("by", "name"), P("target", "Box"), P("property", "value"), P("output", "value")),
            Cmd("desktop", P("action", "exists"), P("window", "Invoices*"), P("by", "name"), P("target", "Save"), P("output", "hasSave")),
            Cmd("desktop", P("action", "getchildren"), P("window", "Invoices*"), P("by", "name"), P("target", "Panel"), P("output", "children")),
            Cmd("sendkeys", P("window", "Invoices*"), P("keys", "{CTRL}s"), P("interval", "20"), P("activate", "false")));

        Assert.Null(result.Error);
        Assert.Contains("element Type hello", desktop.Calls);
        Assert.Contains("element Select B", desktop.Calls);
        Assert.Contains("set value=42", desktop.Calls);
        Assert.Contains(desktop.Calls, call => call.StartsWith("keys ") && call.EndsWith(" 20 False"));
        Assert.Equal(13, desktop.Calls.Count(call => call.StartsWith("element ")));
        Assert.Equal("value of Box", context.GetVariable("value"));
        Assert.Equal(true, context.GetVariable("hasSave"));
        var child = (Dictionary<string, object?>)Assert.Single((List<object?>)context.GetVariable("children")!)!;
        Assert.Equal("okButton", child["AutomationId"]);
        Assert.Equal(ElementLocator.Name, desktop.LastElement!.By);
    }

    [Fact]
    public async Task Mouse_actions_reach_the_desktop_with_their_positions()
    {
        var (result, context, desktop) = await Run(
            Cmd("mouse", P("action", "click"), P("x", "100"), P("y", "50")),
            Cmd("mouse", P("action", "doubleclick"), P("window", "Invoices*"), P("x", "10"), P("y", "20")),
            Cmd("mouse", P("action", "rightclick")),
            Cmd("mouse", P("action", "middleclick"), P("x", "1"), P("y", "2")),
            Cmd("mouse", P("action", "move"), P("x", "5"), P("y", "6")),
            Cmd("mouse", P("action", "drag"), P("x", "5"), P("y", "6"), P("tox", "50"), P("toy", "60")),
            Cmd("mouse", P("action", "scroll"), P("amount", "-3")),
            Cmd("mouse", P("action", "getposition"), P("output", "screen")),
            Cmd("mouse", P("action", "getposition"), P("window", "Invoices*"), P("output", "inWindow")));

        Assert.Null(result.Error);
        Assert.Equal(
            [
                new MouseRequest(MouseAction.Click, 100, 50),
                new MouseRequest(MouseAction.DoubleClick, 10, 20),
                new MouseRequest(MouseAction.RightClick),
                new MouseRequest(MouseAction.MiddleClick, 1, 2),
                new MouseRequest(MouseAction.Move, 5, 6),
                new MouseRequest(MouseAction.Drag, 5, 6, 50, 60),
                new MouseRequest(MouseAction.Scroll, Amount: -3),
            ],
            desktop.Mouse.Select(call => call.Request));
        Assert.Null(desktop.Mouse[0].Window);
        Assert.Equal("Invoices*", desktop.Mouse[1].Window!.Title);
        Assert.Equal(300m, ((Dictionary<string, object?>)context.GetVariable("screen")!)["X"]);
        Assert.Equal(20m, ((Dictionary<string, object?>)context.GetVariable("inWindow")!)["Y"]);
    }

    [Fact]
    public async Task Screenshots_take_a_window_an_area_or_the_whole_screen()
    {
        var file = Path.Combine(Path.GetTempPath(), "botream-shot.png");
        var (result, context, desktop) = await Run(
            Cmd("screenshot", P("file", file), P("output", "saved")),
            Cmd("screenshot", P("file", file), P("window", "Invoices*"), P("x", "10"), P("width", "200"), P("height", "100")));

        Assert.Null(result.Error);
        Assert.Equal([$"screenshot  {file}", $"screenshot Invoices* {file}"], desktop.Calls.Where(call => call.StartsWith("screenshot")));
        Assert.Equal(new ScreenArea(10, 0, 200, 100), desktop.LastArea);
        Assert.Equal(file, context.GetVariable("saved"));

        var (wrongType, _, _) = await Run(Cmd("screenshot", P("file", "shot.gif")));
        Assert.Contains("saved as .png, .jpg or .bmp", wrongType.Error!.Message);
        var (halfArea, _, _) = await Run(Cmd("screenshot", P("file", file), P("width", "200")));
        Assert.Contains("An area needs --width and --height", halfArea.Error!.Message);
    }

    [Theory]
    [InlineData("move", "Missing required parameter --x")]
    [InlineData("halfclick", "--x and --y must be given together")]
    [InlineData("drag", "Missing required parameter --tox")]
    [InlineData("scroll", "Missing required parameter --amount")]
    [InlineData("wave", "Unknown mouse action 'wave'")]
    public async Task Invalid_mouse_commands_explain_themselves(string kind, string expected)
    {
        var command = kind switch
        {
            "halfclick" => Cmd("mouse", P("action", "click"), P("x", "1")),
            "drag" => Cmd("mouse", P("action", "drag"), P("x", "1"), P("y", "2")),
            _ => Cmd("mouse", P("action", kind)),
        };
        var (result, _, _) = await Run(command);
        Assert.Contains(expected, result.Error!.Message);
    }

    [Theory]
    [InlineData("window", "fly", "Unknown window action 'fly'")]
    [InlineData("window", "attach", "window --action:attach needs --title or --path")]
    [InlineData("window", "activate", "Missing required parameter --window")]
    [InlineData("window", "getproperty", "Unknown window property 'Colour'")]
    [InlineData("desktop", "click", "Unknown locator 'css'")]
    [InlineData("desktop", "dance", "Unknown desktop action 'dance'")]
    public async Task Invalid_commands_explain_themselves(string type, string action, string expected)
    {
        CommandNode command = (type, action) switch
        {
            ("window", "activate") => Cmd("window", P("action", action)),
            ("window", "attach") => Cmd("window", P("action", action), P("output", "w")),
            ("window", "getproperty") => Cmd("window", P("action", action), P("window", "X"), P("property", "Colour"), P("output", "p")),
            ("desktop", "click") => Cmd("desktop", P("action", action), P("window", "X"), P("by", "css"), P("target", "t")),
            ("desktop", _) => Cmd("desktop", P("action", action), P("window", "X"), P("by", "name"), P("target", "t")),
            _ => Cmd("window", P("action", action), P("window", "X")),
        };
        var (result, _, _) = await Run(command);
        Assert.Contains(expected, result.Error!.Message);
    }

    [Theory]
    [InlineData(null, DesktopTechnology.Auto)]
    [InlineData("", DesktopTechnology.Auto)]
    [InlineData("auto", DesktopTechnology.Auto)]
    [InlineData("uia3", DesktopTechnology.Uia3)]
    [InlineData("UIA2", DesktopTechnology.Uia2)]
    public async Task Technology_picks_the_ui_automation_tree_of_the_element(string? technology, DesktopTechnology expected)
    {
        var parameters = new List<(string, string)> { P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "Save") };
        if (technology is not null) parameters.Add(P("technology", technology));
        var (result, _, desktop) = await Run(Cmd("desktop", [.. parameters]));

        Assert.Null(result.Error);
        Assert.Equal(expected, desktop.LastElement!.Technology);
    }

    [Fact]
    public async Task An_unknown_technology_fails_the_command()
    {
        var (result, _, _) = await Run(Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "Save"), P("technology", "msaa")));

        Assert.Contains("--technology must be auto, uia3 or uia2", result.Error!.Message);
    }

    [Fact]
    public async Task Anchors_and_fallbacks_use_the_technology_of_the_command()
    {
        var (anchored, _, desktop) = await Run(
            Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "name"), P("target", "OK"), P("anchor", "name=Total"), P("technology", "uia2")));
        Assert.Null(anchored.Error);
        Assert.Equal(DesktopTechnology.Uia2, desktop.LastAnchor!.Technology);
        Assert.Equal(DesktopTechnology.Uia2, desktop.LastElement!.Technology);

        var fallbackDesktop = new FakeDesktop();
        fallbackDesktop.Missing.Add("btnSaveOld");
        fallbackDesktop.Present.Add("Save document");
        var (fellBack, _, _) = await Run(fallbackDesktop,
            Cmd("desktop", P("action", "click"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSaveOld"), P("fallback", "name=Save document"), P("technology", "uia2")));
        Assert.Null(fellBack.Error);
        Assert.Equal(new ElementQuery(new WindowQuery(null, "Invoices*"), ElementLocator.Name, "Save document") { Technology = DesktopTechnology.Uia2 }, fallbackDesktop.LastElement);
    }

    [Fact]
    public void Locators_and_technologies_parse()
    {
        Assert.Equal(DesktopTechnology.Uia2, DesktopParams.ParseLocator("name=OK", new WindowQuery(null, "X"), DesktopTechnology.Uia2).Technology);
        Assert.Equal(DesktopTechnology.Auto, DesktopParams.ParseLocator("//Button", new WindowQuery(null, "X")).Technology);
        Assert.True(DesktopTechnologies.TryParse(" Uia3 ", out var uia3));
        Assert.Equal(DesktopTechnology.Uia3, uia3);
        Assert.False(DesktopTechnologies.TryParse("uia1", out _));
        Assert.Equal("uia2", DesktopTechnologies.ToText(DesktopTechnology.Uia2));
    }

    [Fact]
    public void Window_variables_need_a_path_title_or_handle()
    {
        var empty = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase) { ["Title"] = "", ["Handle"] = 0m };
        Assert.Throws<Engine.DslRuntimeException>(() => DesktopParams.ToWindowQuery(empty));
        Assert.Throws<Engine.DslRuntimeException>(() => DesktopParams.ToWindowQuery(""));
        Assert.Equal(new WindowQuery(@"C:\app.exe", null), DesktopParams.ToWindowQuery(new Dictionary<string, object?> { ["Path"] = @"C:\app.exe" }));
    }
}
