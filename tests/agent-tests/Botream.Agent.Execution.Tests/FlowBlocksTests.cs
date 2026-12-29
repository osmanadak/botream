using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>The retry block, loop --index / --check:after and switch as the server sends it (if/elseif/else).</summary>
public sealed class FlowBlocksTests
{
    private static CommandNode Count() => Cmd("variable", P("action", "increment"), P("name", "c"));

    private static CommandNode Counter(string start = "0") => Cmd("set", P("name", "c"), P("type", "number"), P("value", start));

    private static CommandNode FailWhile(string condition, string message = "not yet") =>
        Block("if", [P("condition", condition)], [Cmd("throw", P("message", message), P("type", "system"))]);

    // ─── retry ───

    [Fact]
    public async Task Retry_runs_the_body_again_until_it_goes_through()
    {
        var (result, context, log) = await RunAsync(
        [
            Counter(),
            Block("retry", [P("times", "3"), P("interval", "0")], [Count(), FailWhile("$c$ < 3")]),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(3m, context.GetVariable("c"));
        var warnings = log.Messages(ExecutionLogLevel.Warning).ToList();
        Assert.Equal(2, warnings.Count);
        Assert.StartsWith("Attempt 2 of 3 after: not yet (line ", warnings[0]);
        Assert.StartsWith("Attempt 3 of 3 after: not yet", warnings[1]);
    }

    [Fact]
    public async Task After_the_last_attempt_the_error_goes_to_the_enclosing_catch()
    {
        var (result, context, _) = await RunAsync(
        [
            Counter(),
            Block("try", [],
            [
                Block("retry", [P("times", "2"), P("interval", "0")], [Count(), FailWhile("true", "boom")]),
            ], Clause("catch", [P("errormessage", "why")])),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(2m, context.GetVariable("c"));
        Assert.Equal("boom", context.GetVariable("why"));
    }

    [Fact]
    public async Task Until_retries_while_the_condition_is_false_and_fails_when_it_stays_false()
    {
        var (done, context, _) = await RunAsync(
        [
            Counter(),
            Block("retry", [P("times", "5"), P("interval", "0"), P("until", "$c$ >= 3")], [Count()]),
        ]);
        Assert.Equal(ExecutionStatus.Completed, done.Status);
        Assert.Equal(3m, context.GetVariable("c"));

        var retry = Block("retry", [P("times", "2"), P("interval", "0"), P("until", "$c$ > 10")], [Count()]);
        var (failed, failedContext, _) = await RunAsync([Counter(), retry]);
        Assert.Equal(ExecutionStatus.Failed, failed.Status);
        Assert.Equal(2m, failedContext.GetVariable("c"));
        Assert.Contains("still false after 2 attempts", failed.Error!.Message);
        Assert.Equal(retry.Line, failed.Error.CommandLine);
    }

    [Fact]
    public async Task Business_errors_are_not_retried()
    {
        var (result, context, _) = await RunAsync(
        [
            Counter(),
            Block("retry", [P("times", "3"), P("interval", "0")], [Count(), Cmd("throw", P("message", "Invoice has no total"))]),
        ]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(1m, context.GetVariable("c"));
        Assert.Equal("Invoice has no total", result.Error!.Message);
    }

    [Fact]
    public async Task Break_inside_retry_leaves_the_loop_around_it()
    {
        var (result, context, _) = await RunAsync(
        [
            Counter(),
            Block("loop", [P("type", "range"), P("from", "1"), P("to", "3"), P("variable", "i")],
            [
                Block("retry", [P("times", "3"), P("interval", "0")], [Count(), Cmd("break")]),
            ]),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(1m, context.GetVariable("c"));
    }

    [Fact]
    public async Task The_debugger_stops_only_at_the_error_of_the_last_attempt()
    {
        var failing = Cmd("throw", P("message", "boom"), P("type", "system"));
        var retry = Block("retry", [P("times", "3"), P("interval", "0")], [failing]);
        var stops = new List<(string Reason, string CommandId)>();
        ExecutionDebugger? debugger = null;
        debugger = new ExecutionDebugger([], pauseOnError: true)
        {
            Paused = pause =>
            {
                stops.Add((pause.Reason, pause.Command.Id));
                debugger!.Apply(DebugAction.Continue);
            },
        };
        var context = new TaskExecutionContext(new CollectingSink()) { Debugger = debugger };
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));

        var result = await CreateEngine().RunAsync([retry], context, timeout.Token);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal([("error", failing.Id)], stops);
    }

    [Fact]
    public async Task Cancelling_during_the_wait_between_attempts_cancels_the_run()
    {
        using var cancel = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
        var (result, _, _) = await RunAsync(
            [Block("retry", [P("times", "3"), P("interval", "30")], [FailWhile("true")])],
            cancellationToken: cancel.Token);

        Assert.Equal(ExecutionStatus.Cancelled, result.Status);
    }

    // ─── loop --index / --check ───

    [Fact]
    public async Task Index_holds_the_position_of_the_round_starting_at_zero()
    {
        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "names"), P("type", "list"), P("value", "[\"x\",\"y\",\"z\"]")),
            Block("loop", [P("type", "list"), P("list", "$names$"), P("variable", "item"), P("index", "i")],
            [
                Cmd("log", P("message", "$i$:$item$ = $names[0]$")),
            ]),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(["0:x = x", "1:y = x", "2:z = x"], log.Messages(ExecutionLogLevel.Info));
        Assert.Equal(2m, context.GetVariable("i"));
    }

    [Fact]
    public async Task Index_counts_files_and_rows_too()
    {
        var folder = Directory.CreateTempSubdirectory().FullName;
        File.WriteAllText(Path.Combine(folder, "a.txt"), "");
        File.WriteAllText(Path.Combine(folder, "b.txt"), "");
        try
        {
            var (_, _, log) = await RunAsync(
            [
                Block("loop", [P("type", "eachfile"), P("folder", folder), P("variable", "file"), P("index", "n")], [Cmd("log", P("message", "$n$ $file.Name$"))]),
                Cmd("set", P("name", "table"), P("type", "datatable"), P("value", "[{\"A\":\"r1\"},{\"A\":\"r2\"}]")),
                Block("loop", [P("type", "datatable"), P("table", "$table$"), P("variable", "row"), P("index", "n")], [Cmd("log", P("message", "$n$ $row.A$"))]),
            ]);

            Assert.Equal(["0 a.txt", "1 b.txt", "0 r1", "1 r2"], log.Messages(ExecutionLogLevel.Info));
        }
        finally
        {
            Directory.Delete(folder, true);
        }
    }

    [Theory]
    [InlineData("after", 11)]
    [InlineData("before", 10)]
    public async Task Check_after_runs_the_body_once_before_testing(string check, int expected)
    {
        var (result, context, _) = await RunAsync(
        [
            Counter("10"),
            Block("loop", [P("type", "condition"), P("condition", "$c$ < 3"), P("check", check)], [Count()]),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal((decimal)expected, context.GetVariable("c"));
    }

    [Fact]
    public async Task Check_after_repeats_while_the_condition_holds_and_continue_tests_it()
    {
        var (_, context, _) = await RunAsync(
        [
            Counter(),
            Block("loop", [P("type", "condition"), P("condition", "$c$ < 3"), P("check", "after")],
            [
                Count(),
                Cmd("continue"),
            ]),
        ]);

        Assert.Equal(3m, context.GetVariable("c"));
    }

    // ─── switch (the server sends it as if/elseif/else, see withSwitchAsIf) ───

    [Theory]
    [InlineData("Approved", "approved")]
    [InlineData("REJECTED", "rejected")]
    [InlineData("1.0", "one")]
    [InlineData("other", "default")]
    public async Task Switch_as_sent_to_agents_picks_the_first_matching_case(string status, string expected)
    {
        // switch --value:$status$ --ignorecase:true / case Approved / case rejected / case 1 / default
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "status"), P("type", "string"), P("value", status)),
            Block("if", [P("type", "string"), P("left", "$status$"), P("operator", "equals"), P("right", "Approved"), P("ignorecase", "true")],
                [Cmd("set", P("name", "picked"), P("value", "approved"))],
                Clause("elseif", [P("type", "string"), P("left", "$status$"), P("operator", "equals"), P("right", "rejected"), P("ignorecase", "true")],
                    Cmd("set", P("name", "picked"), P("value", "rejected"))),
                Clause("elseif", [P("condition", "$status$ = 1")], Cmd("set", P("name", "picked"), P("value", "one"))),
                Clause("else", [], Cmd("set", P("name", "picked"), P("value", "default")))),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(expected, context.GetVariable("picked"));
    }
}
