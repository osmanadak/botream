using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>The engine's debugger: breakpoints, stepping, stopping at errors and the variable snapshot.</summary>
public sealed class DebuggerTests
{
    private sealed record Stop(string Reason, string CommandId, string? Error, IReadOnlyDictionary<string, object?> Variables);

    /// <summary>Runs the commands, answering each stop with the next action.</summary>
    private static async Task<(ExecutionResult Result, List<Stop> Stops)> Debug(
        CommandNode[] commands, string[] breakpoints, DebugAction[] answers, bool pauseOnError = true, bool pauseAtStart = false)
    {
        var stops = new List<Stop>();
        ExecutionDebugger? debugger = null;
        debugger = new ExecutionDebugger(breakpoints, pauseOnError)
        {
            Paused = pause =>
            {
                stops.Add(new Stop(pause.Reason, pause.Command.Id, pause.Error, pause.Variables));
                // Unexpected extra stops continue, so a wrong test fails on its assertions instead of hanging.
                debugger!.Apply(stops.Count <= answers.Length ? answers[stops.Count - 1] : DebugAction.Continue);
            },
        };
        if (pauseAtStart) debugger.Apply(DebugAction.Pause);
        var context = new TaskExecutionContext(new CollectingSink()) { Debugger = debugger };
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var result = await CreateEngine().RunAsync(commands, context, timeout.Token);
        return (result, stops);
    }

    private static CommandNode Log(string message) => Cmd("log", P("message", message));

    [Fact]
    public async Task Steps_over_into_and_out_of_blocks_then_stops_at_the_uncaught_error()
    {
        var first = Cmd("set", P("name", "a"), P("type", "number"), P("value", "1"));
        var inner1 = Log("x");
        var inner2 = Log("y");
        var block = Block("if", [P("condition", "$a$ = 1")], [inner1, inner2]);
        var after = Log("z");
        var failing = Cmd("variable", P("action", "divide"), P("name", "a"), P("value", "0"));

        var (result, stops) = await Debug(
            [first, block, after, failing],
            [first.Id],
            [DebugAction.StepOver, DebugAction.StepInto, DebugAction.StepOut, DebugAction.Continue, DebugAction.Continue]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(
            [("breakpoint", first.Id), ("step", block.Id), ("step", inner1.Id), ("step", after.Id), ("error", failing.Id)],
            stops.Select(stop => (stop.Reason, stop.CommandId)));
        Assert.False(stops[0].Variables.ContainsKey("a")); // stopped before set ran
        Assert.Equal(1m, stops[1].Variables["a"]);
        Assert.Equal("Division by zero", stops[4].Error);
    }

    [Fact]
    public async Task Step_over_runs_a_whole_block_and_handled_errors_do_not_stop()
    {
        var start = Log("start");
        var guarded = Block("try", [], [Cmd("variable", P("action", "divide"), P("name", "missing"), P("value", "0"))], Clause("catch", [], Log("handled")));
        var end = Log("end");

        var (result, stops) = await Debug([start, guarded, end], [], [DebugAction.StepOver, DebugAction.StepOver, DebugAction.Continue], pauseAtStart: true);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal([("pause", start.Id), ("step", guarded.Id), ("step", end.Id)], stops.Select(stop => (stop.Reason, stop.CommandId)));
    }

    [Fact]
    public async Task Errors_are_not_stopped_at_when_turned_off_and_actions_must_fit_the_state()
    {
        var (result, stops) = await Debug([Cmd("variable", P("action", "divide"), P("name", "missing"), P("value", "0"))], [], [], pauseOnError: false);
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Empty(stops);

        var idle = new ExecutionDebugger([], pauseOnError: true);
        Assert.False(idle.Apply(DebugAction.StepOver)); // nothing is stopped
        Assert.True(idle.Apply(DebugAction.Pause));
    }

    [Fact]
    public async Task Breakpoints_can_change_while_debugging_and_loops_stop_every_time()
    {
        var body = Log("item $i$");
        var loop = Block("loop", [P("type", "range"), P("from", "1"), P("to", "3"), P("variable", "i")], [body]);
        ExecutionDebugger? debugger = null;
        var stops = new List<object?>();
        debugger = new ExecutionDebugger([body.Id], pauseOnError: true)
        {
            Paused = pause =>
            {
                stops.Add(pause.Variables["i"]);
                if (stops.Count == 2) debugger!.SetBreakpoints([]); // remove it on the second stop
                debugger!.Apply(DebugAction.Continue);
            },
        };
        var result = await CreateEngine().RunAsync([loop], new TaskExecutionContext(new CollectingSink()) { Debugger = debugger }, CancellationToken.None);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal([1m, 2m], stops);
    }

    [Fact]
    public async Task Commands_run_in_the_stopped_run_with_its_variables_and_it_stays_stopped()
    {
        var stopHere = Log("after");
        var stopped = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var snapshots = new List<IReadOnlyDictionary<string, object?>>();
        var debugger = new ExecutionDebugger([stopHere.Id], pauseOnError: true)
        {
            Paused = pause =>
            {
                snapshots.Add(pause.Variables);
                stopped.TrySetResult();
            },
        };
        var engine = CreateEngine();
        var context = new TaskExecutionContext(new CollectingSink()) { Debugger = debugger };
        debugger.Runner = async (commands, token) => await engine.ExecuteBlockAsync(commands, context, token);
        Assert.False((await debugger.RunWhilePausedAsync([Log("too early")])).Ok);

        var run = engine.RunAsync([Cmd("set", P("name", "total"), P("type", "number"), P("value", "10")), stopHere], context, CancellationToken.None);
        await stopped.Task.WaitAsync(TimeSpan.FromSeconds(10));

        // A block changed and tried again: it sees and changes the run's variables.
        var added = await debugger.RunWhilePausedAsync([Cmd("variable", P("action", "add"), P("name", "total"), P("value", "5"))]);
        Assert.Equal(new ImmediateRunResult(true, null, 1), added);
        Assert.Equal(15m, context.GetVariable("total"));
        Assert.Equal(15m, snapshots[^1]["total"]);

        // A failing block is reported, not thrown into the run, and breakpoints inside it do not stop.
        var failed = await debugger.RunWhilePausedAsync([stopHere, Cmd("throw", P("message", "Not like this"))]);
        Assert.False(failed.Ok);
        Assert.Equal("Not like this", failed.Error);
        Assert.True(debugger.IsPaused);

        Assert.True(debugger.Apply(DebugAction.Continue));
        var result = await run.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.False((await debugger.RunWhilePausedAsync([Log("too late")])).Ok);
    }

    [Fact]
    public void Snapshots_mask_secrets_and_cut_big_values()
    {
        var context = new TaskExecutionContext(new CollectingSink());
        context.Secrets.Add("s3cret-value");
        context.SetVariable("token", "Bearer s3cret-value");
        context.SetVariable("long", new string('x', 5_000));
        context.SetVariable("rows", Enumerable.Range(0, 500).Select(i => (object?)(decimal)i).ToList());

        var snapshot = ExecutionDebugger.Snapshot(context);

        Assert.DoesNotContain("s3cret-value", (string)snapshot["token"]!);
        Assert.EndsWith("(5000 characters)", (string)snapshot["long"]!);
        var rows = (List<object?>)snapshot["rows"]!;
        Assert.Equal(201, rows.Count);
        Assert.Equal("… 300 more items", rows[^1]);
    }
}
