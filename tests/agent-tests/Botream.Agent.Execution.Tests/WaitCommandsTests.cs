using Botream.Agent.Automation.Web;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary><c>wait</c> on files, folders, windows, desktop elements and the screen (web waits: WebAutomationTests).</summary>
public sealed class WaitCommandsTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "botream-wait-" + Guid.NewGuid().ToString("N"));

    public WaitCommandsTests() => Directory.CreateDirectory(_root);

    public void Dispose() => Directory.Delete(_root, recursive: true);

    private string At(string relative) => Path.Combine(_root, relative);

    private static async Task<(ExecutionResult Result, Context.TaskExecutionContext Context, DesktopCommandsTests.FakeDesktop Desktop)> Run(
        DesktopCommandsTests.FakeDesktop? desktop, params CommandNode[] commands)
    {
        desktop ??= new DesktopCommandsTests.FakeDesktop();
        var engine = CreateEngine(new WaitExecutor(new PlaywrightWebAutomationFactory(new WebAutomationOptions()), desktop));
        var (result, context, _) = await RunAsync(commands, engine: engine);
        return (result, context, desktop);
    }

    private static ScreenSnapshot Screen(params int[] pixels) => new(pixels.Length, 1, pixels);

    [Fact]
    public async Task File_and_folder_waits_follow_the_file_system()
    {
        var appears = Task.Delay(300).ContinueWith(_ => File.WriteAllText(At("report-7.xlsx"), "x"));
        var (result, context, _) = await Run(null,
            Cmd("wait", P("type", "fileexists"), P("path", At("report-*.xlsx")), P("timeout", "5")),
            Cmd("wait", P("type", "folderexists"), P("path", _root), P("timeout", "1")),
            Cmd("wait", P("type", "foldernotexists"), P("path", At("missing")), P("timeout", "1")),
            Cmd("wait", P("type", "filenotexists"), P("path", At("report-7.xlsx")), P("timeout", "0.3"), P("output", "gone")));
        await appears;

        Assert.Null(result.Error);
        Assert.Equal(false, context.GetVariable("gone"));
    }

    [Fact]
    public async Task A_timeout_lets_the_task_go_on_unless_failontimeout_is_set()
    {
        // The default: a warning, --output false, and the next command runs.
        var engine = CreateEngine(new WaitExecutor(new PlaywrightWebAutomationFactory(new WebAutomationOptions()), new DesktopCommandsTests.FakeDesktop()));
        var (result, context, log) = await RunAsync(
        [
            Cmd("wait", P("type", "fileexists"), P("path", At("never.txt")), P("timeout", "0.3"), P("output", "found")),
            Cmd("wait", P("type", "fileexists"), P("path", At("never.txt")), P("timeout", "0.3")),
            Cmd("log", P("message", "still running")),
        ], engine: engine);
        Assert.Null(result.Error);
        Assert.Equal(false, context.GetVariable("found"));
        Assert.Contains("still running", log.Messages());
        Assert.Equal(2, log.Messages(ExecutionLogLevel.Warning).Count(message => message.StartsWith("Gave up after 0.3s")));

        var (failed, _, _) = await Run(null, Cmd("wait", P("type", "fileexists"), P("path", At("never.txt")), P("timeout", "0.3"), P("failontimeout", "true")));
        Assert.Contains("Timed out after 0.3s waiting until file", failed.Error!.Message);
    }

    [Fact]
    public async Task Window_and_desktop_element_waits()
    {
        // The fake knows the window "Invoices*" and, inside it, the element named "Save".
        var (result, context, desktop) = await Run(null,
            Cmd("wait", P("type", "windowexists"), P("window", "Invoices*")),
            Cmd("wait", P("type", "windownotexists"), P("window", "Invoices*"), P("output", "closed")),
            Cmd("wait", P("type", "desktopelement"), P("window", "Invoices*"), P("by", "name"), P("target", "Save")),
            Cmd("wait", P("type", "desktopelementgone"), P("window", "Invoices*"), P("by", "name"), P("target", "Spinner"), P("timeout", "1")),
            Cmd("wait", P("type", "desktopelementgone"), P("window", "Invoices*"), P("by", "name"), P("target", "Save"), P("timeout", "0.3"), P("output", "saveGone")));

        Assert.Null(result.Error);
        Assert.Equal(true, context.GetVariable("closed"));
        Assert.Equal(false, context.GetVariable("saveGone"));
        Assert.Equal(["state True", "state False"], desktop.Calls.Where(call => call != "dispose"));
    }

    [Fact]
    public async Task Screen_change_waits_for_a_difference_in_the_area()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        foreach (var screen in new[] { Screen(1, 1, 1), Screen(1, 1, 1), Screen(1, 2, 1) }) desktop.Screens.Enqueue(screen);

        var (result, context, _) = await Run(desktop,
            Cmd("wait", P("type", "screenchange"), P("window", "Invoices*"), P("x", "10"), P("y", "20"), P("width", "300"), P("height", "40"), P("timeout", "5"), P("output", "changed")));

        Assert.Null(result.Error);
        Assert.Equal(true, context.GetVariable("changed"));
        Assert.Equal(new ScreenArea(10, 20, 300, 40), desktop.LastArea);
        Assert.Equal(new WindowQuery(null, "Invoices*"), desktop.LastWindow);
    }

    [Fact]
    public async Task Changes_within_the_tolerance_do_not_count()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(Screen([.. Enumerable.Repeat(0, 100)]));
        desktop.Screens.Enqueue(Screen([1, .. Enumerable.Repeat(0, 99)])); // 1% differs, e.g. a blinking cursor

        var (result, context, _) = await Run(desktop,
            Cmd("wait", P("type", "screenchange"), P("tolerance", "2"), P("timeout", "0.6"), P("output", "changed")));

        Assert.Null(result.Error);
        Assert.Equal(false, context.GetVariable("changed"));
        Assert.Null(desktop.LastArea); // the whole screen
    }

    [Fact]
    public async Task Screen_stable_waits_until_nothing_changes_for_a_while()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        foreach (var screen in new[] { Screen(1), Screen(2), Screen(3), Screen(3) }) desktop.Screens.Enqueue(screen);

        var started = DateTime.UtcNow;
        var (result, _, _) = await Run(desktop,
            Cmd("wait", P("type", "screenchange"), P("until", "stable"), P("stablefor", "0.5"), P("timeout", "5")));

        Assert.Null(result.Error);
        // Two changes (≈0.5s of polling) and then 0.5s without any.
        Assert.InRange((DateTime.UtcNow - started).TotalSeconds, 0.9, 4);
    }

    [Theory]
    [InlineData("screenchange", "width", "An area needs --width and --height")]
    [InlineData("screenchange", "until", "Unknown --until 'soon'")]
    [InlineData("desktopelement", "by", "Unknown locator 'css'")]
    [InlineData("imageappears", "type", "Unknown wait type 'imageappears'")]
    public async Task Invalid_waits_explain_themselves(string type, string param, string expected)
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(Screen(1));
        CommandNode command = param switch
        {
            "width" => Cmd("wait", P("type", type), P("width", "10")),
            "until" => Cmd("wait", P("type", type), P("until", "soon")),
            "by" => Cmd("wait", P("type", type), P("window", "X"), P("by", "css"), P("target", "t")),
            _ => Cmd("wait", P("type", type)),
        };
        var (result, _, _) = await Run(desktop, command);
        Assert.Contains(expected, result.Error!.Message);
    }

    [Fact]
    public void Snapshot_difference_is_the_share_of_changed_pixels()
    {
        Assert.Equal(0, Screen(1, 2, 3, 4).DifferenceFrom(Screen(1, 2, 3, 4)));
        Assert.Equal(25, Screen(1, 2, 3, 4).DifferenceFrom(Screen(1, 2, 3, 9)));
        Assert.Equal(100, Screen(1, 2).DifferenceFrom(Screen(1, 2, 3))); // resized
    }
}
