using System.Diagnostics;
using Task1.Agent.Automation.Desktop;
using Task1.Agent.Core.Input;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Commands;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Expressions;
using static Task1.Agent.Execution.Tests.Dsl;

namespace Task1.Agent.Execution.Tests;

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

/// <summary>
/// Drives a real Notepad through FlaUI. Opt-in (TASK1_TEST_DESKTOP=1) because it opens a window
/// and sends keystrokes to the interactive desktop.
/// </summary>
public sealed class DesktopAutomationTests : IDisposable
{
    private static readonly bool Enabled = Environment.GetEnvironmentVariable("TASK1_TEST_DESKTOP") == "1";
    private readonly Process? _notepad;

    public DesktopAutomationTests()
    {
        if (Enabled) _notepad = Process.Start("notepad.exe");
    }

    public void Dispose()
    {
        if (_notepad is { HasExited: false }) _notepad.Kill();
        _notepad?.Dispose();
    }

    private string Title => "*Notepad";

    [Fact]
    public async Task Types_reads_and_manages_a_notepad_window()
    {
        if (!Enabled) return;
        var factory = new FlaUiDesktopAutomationFactory();
        var engine = CreateEngine(new WindowExecutor(factory), new DesktopExecutor(factory), new SendKeysExecutor(factory));
        var (result, context, log) = await RunAsync(
        [
            Cmd("window", P("action", "wait"), P("window", Title), P("timeout", "10")),
            Cmd("window", P("action", "restore"), P("window", Title)),
            Cmd("window", P("action", "resize"), P("window", Title), P("width", "640"), P("height", "480")),
            Cmd("window", P("action", "getproperty"), P("window", Title), P("property", "Width"), P("output", "width")),
            Cmd("sendkeys", P("window", Title), P("keys", "Hello[ENTER]World [[1]")),
            Cmd("desktop", P("action", "getproperty"), P("window", Title), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "typed")),
            Cmd("desktop", P("action", "type"), P("window", Title), P("by", "classname"), P("target", "Edit"), P("value", "Replaced")),
            Cmd("desktop", P("action", "getproperty"), P("window", Title), P("by", "classname"), P("target", "Edit"), P("property", "value"), P("output", "replaced")),
            Cmd("desktop", P("action", "exists"), P("window", Title), P("by", "automationid"), P("target", "does-not-exist"), P("output", "missing")),
            Cmd("window", P("action", "exists"), P("window", Title), P("output", "exists")),
            Cmd("window", P("action", "list"), P("output", "windows")),
        ], engine: engine);

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal(640m, context.GetVariable("width"));
        Assert.Equal("Hello\r\nWorld [1]", context.GetVariable("typed"));
        Assert.Equal("Replaced", context.GetVariable("replaced"));
        Assert.Equal(false, context.GetVariable("missing"));
        Assert.Equal(true, context.GetVariable("exists"));
        Assert.NotEmpty((List<object?>)context.GetVariable("windows")!);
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

        Assert.True(await evaluator.EvaluateAsync(Condition("windowexists", Title), context, default));
        Assert.False(await evaluator.EvaluateAsync(Condition("windowexists", "No such window 42*", "0"), context, default));

        _notepad!.Kill();
        Assert.True(await evaluator.EvaluateAsync(Condition("windownotexists", Title), context, default));
    }
}
