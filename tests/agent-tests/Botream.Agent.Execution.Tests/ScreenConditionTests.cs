using Botream.Agent.Automation.Desktop;
using Botream.Agent.Automation.Web;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>
/// <c>if/elseif --type:desktopelementexists|desktopelementnotexists|imageexists|imagenotexists</c> and
/// <c>wait --type:image|imagegone</c> against the fake desktop (web element conditions: WebAutomationTests).
/// </summary>
public sealed class ScreenConditionTests
{
    private const string PictureId = "4f1d2c3b-aaaa-4bbb-8ccc-123456789abc";

    private static async Task<(ExecutionResult Result, TaskExecutionContext Context)> Run(DesktopCommandsTests.FakeDesktop desktop, params CommandNode[] commands)
    {
        var context = new TaskExecutionContext(new CollectingSink())
        {
            Pictures = new Dictionary<string, byte[]> { [PictureId] = PictureFile.ToPng(ImageCommandTests.Button()) },
        };
        var engine = CreateEngine(new WaitExecutor(new PlaywrightWebAutomationFactory(new WebAutomationOptions()), desktop));
        return (await engine.RunAsync(commands, context, CancellationToken.None), context);
    }

    private static CommandNode Set(string name, string value) => Cmd("set", P("name", name), P("type", "string"), P("value", value));

    [Fact]
    public async Task Desktop_element_conditions_answer_without_failing_on_a_missing_element()
    {
        // The fake window "Invoices*" holds the element named "Save" and nothing else.
        (string, string)[] Element(string type, string target, params (string, string)[] more) =>
            [P("type", type), P("window", "Invoices*"), P("by", "name"), P("target", target), .. more];

        var (result, context) = await Run(new DesktopCommandsTests.FakeDesktop(),
            Block("if", Element("desktopelementexists", "Save"), [Set("save", "there")], Clause("else", [], Set("save", "missing"))),
            // Waiting 0.3 s for an element that never comes: false, then the elseif.
            Block("if", Element("desktopelementexists", "Spinner", P("timeout", "0.3")), [Set("spinner", "there")],
                Clause("elseif", Element("desktopelementnotexists", "Spinner"), Set("spinner", "gone"))),
            Block("if", Element("desktopelementnotexists", "Save", P("timeout", "0.3")), [Set("saveGone", "yes")], Clause("else", [], Set("saveGone", "no"))),
            // A fallback locator that finds it counts (the window changed since the capture).
            Block("if", [P("type", "desktopelementexists"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSaveOld"), P("fallback", "name=Save")],
                [Set("viaFallback", "yes")]));

        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Equal("there", context.GetVariable("save"));
        Assert.Equal("gone", context.GetVariable("spinner"));
        Assert.Equal("no", context.GetVariable("saveGone"));
        Assert.Equal("yes", context.GetVariable("viaFallback"));
    }

    [Fact]
    public async Task Picture_conditions_look_at_the_screen_and_in_a_window()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(ImageCommandTests.Screen());

        var (result, context) = await Run(desktop,
            Block("if", [P("type", "imageexists"), P("image", PictureId)], [Set("onScreen", "yes")]),
            Block("if", [P("type", "imagenotexists"), P("image", PictureId)], [Set("where", "nowhere")],
                Clause("elseif", [P("type", "imageexists"), P("image", PictureId), P("window", "Invoices*"), P("similarity", "95")], Set("where", "window"))),
            // A window that is not open holds no picture.
            Block("if", [P("type", "imageexists"), P("image", PictureId), P("window", "Closed*")], [Set("closed", "yes")], Clause("else", [], Set("closed", "no"))));

        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Equal("yes", context.GetVariable("onScreen"));
        Assert.Equal("window", context.GetVariable("where"));
        Assert.Equal("no", context.GetVariable("closed"));
        // Each window is looked for once, without waiting for it.
        Assert.Equal(2, desktop.Calls.Count(call => call == "state True"));
        Assert.Equal("Closed*", desktop.LastWindow?.Title);
    }

    [Fact]
    public async Task Picture_conditions_and_waits_wait_for_it_to_go_or_come()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        // The picture is there twice, then gone for good.
        desktop.Screens.Enqueue(ImageCommandTests.Screen());
        desktop.Screens.Enqueue(ImageCommandTests.Screen());
        desktop.Screens.Enqueue(ImageCommandTests.Screen(withButton: false));

        var (result, context) = await Run(desktop,
            Block("if", [P("type", "imagenotexists"), P("image", PictureId), P("timeout", "5")], [Set("spinner", "gone")]),
            Cmd("wait", P("type", "imagegone"), P("image", PictureId), P("timeout", "1"), P("output", "goneAgain")),
            Cmd("wait", P("type", "image"), P("image", PictureId), P("timeout", "0.3"), P("output", "back")),
            Block("if", [P("type", "imageexists"), P("image", PictureId), P("timeout", "0.3")], [Set("late", "yes")], Clause("else", [], Set("late", "no"))));

        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Equal("gone", context.GetVariable("spinner"));
        Assert.Equal(true, context.GetVariable("goneAgain"));
        Assert.Equal(false, context.GetVariable("back"));
        Assert.Equal("no", context.GetVariable("late"));
    }

    [Fact]
    public async Task Screen_conditions_need_the_wait_command_and_explain_bad_params()
    {
        var context = new TaskExecutionContext(new CollectingSink());
        await Assert.ThrowsAsync<CommandNotSupportedException>(() =>
            new ConditionEvaluator().EvaluateAsync(new Dictionary<string, string> { ["type"] = "imageexists", ["image"] = PictureId }, context, CancellationToken.None));

        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(ImageCommandTests.Screen());
        var (similarity, _) = await Run(desktop, Block("if", [P("type", "imageexists"), P("image", PictureId), P("similarity", "20")], []));
        Assert.Contains("--similarity is a percentage from 50 to 100", similarity.Error!.Message);
        var (negative, _) = await Run(desktop, Block("if", [P("type", "imageexists"), P("image", PictureId), P("timeout", "-1")], []));
        Assert.Contains("--timeout cannot be negative", negative.Error!.Message);
    }
}
