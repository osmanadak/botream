using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>The task error handler (onerror … endonerror) and --onerror:continue / --errorto.</summary>
public sealed class ErrorHandlingTests
{
    private static CommandNode Counter(string name = "c") => Cmd("set", P("name", name), P("type", "number"), P("value", "0"));

    private static CommandNode Count(string name = "c") => Cmd("variable", P("action", "increment"), P("name", name));

    private static CommandNode Fail(string message = "boom") => Cmd("throw", P("message", message), P("type", "system"));

    private static CommandNode Handler((string, string)[] parameters, params CommandNode[] body) => Block("onerror", parameters, body);

    // ─── onerror ───

    [Fact]
    public async Task The_handler_does_not_run_in_the_normal_flow()
    {
        var (result, context, _) = await RunAsync(
        [
            Counter(),
            Count(),
            Handler([], Cmd("set", P("name", "handled"), P("value", "yes"))),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(1m, context.GetVariable("c"));
        Assert.False(context.HasVariable("handled"));
    }

    [Fact]
    public async Task An_unhandled_error_runs_the_handler_with_the_error_and_the_run_still_fails()
    {
        var failing = Fail("Portal is down");
        var (result, context, log) = await RunAsync(
        [
            Counter(),
            failing,
            Count(),
            Handler([], Cmd("set", P("name", "why"), P("value", "$error.Message$ at $error.CommandLine$ ($error.CommandType$, $error.Type$)"))),
        ]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal("Portal is down", result.Error!.Message);
        Assert.Equal(failing.Line, result.Error.CommandLine);
        // The commands after the failing one did not run; the handler did.
        Assert.Equal(0m, context.GetVariable("c"));
        Assert.Equal($"Portal is down at {failing.Line} (throw, System)", context.GetVariable("why"));
        Assert.Contains(log.Messages(ExecutionLogLevel.Info), message => message.StartsWith("Running the task error handler"));
    }

    [Fact]
    public async Task The_failure_snapshot_is_taken_before_the_handler_runs()
    {
        var (result, _, _) = await RunAsync(
        [
            Cmd("set", P("name", "before"), P("value", "1")),
            Fail(),
            Handler([P("error", "err")], Cmd("set", P("name", "inHandler"), P("value", "1"))),
        ]);

        var variables = result.Error!.Snapshot!.Variables;
        Assert.True(variables.ContainsKey("before"));
        Assert.False(variables.ContainsKey("inHandler"));
        Assert.False(variables.ContainsKey("err"));
    }

    [Fact]
    public async Task Then_complete_ends_the_run_as_completed_with_a_warning_and_the_outputs()
    {
        var (result, context, log) = await RunAsync(
        [
            Cmd("output", P("name", "status"), P("type", "string")),
            Cmd("set", P("name", "status"), P("value", "started")),
            Fail("Invoice has no total"),
            Handler([P("error", "err"), P("then", "complete")], Cmd("set", P("name", "status"), P("value", "failed: $err.Message$"))),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Null(result.Error);
        Assert.Equal("failed: Invoice has no total", result.Outputs["status"]);
        Assert.Equal("Invoice has no total", ((IDictionary<string, object?>)context.GetVariable("err")!)["Message"]);
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.Contains("--then:complete"));
    }

    [Fact]
    public async Task A_catch_handles_the_error_first()
    {
        var (result, context, _) = await RunAsync(
        [
            Counter(),
            Block("try", [], [Fail()], Clause("catch", [])),
            Handler([], Count()),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(0m, context.GetVariable("c"));
    }

    [Fact]
    public async Task An_error_inside_the_handler_is_logged_and_the_run_fails_with_the_original_error()
    {
        var (result, context, log) = await RunAsync(
        [
            Counter(),
            Fail("first"),
            Handler([P("then", "complete")], Count(), Fail("in the handler"), Count()),
        ]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal("first", result.Error!.Message);
        // The handler ran once (no recursion) and stopped at its own error.
        Assert.Equal(1m, context.GetVariable("c"));
        Assert.Contains(log.Messages(ExecutionLogLevel.Error), message => message.StartsWith("The task error handler failed") && message.Contains("in the handler"));
    }

    [Fact]
    public async Task A_bare_throw_in_the_handler_fails_the_run_even_with_then_complete()
    {
        var (result, _, _) = await RunAsync([Fail("first"), Handler([P("then", "complete")], Cmd("throw"))]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal("first", result.Error!.Message);
    }

    [Fact]
    public async Task Stoptask_and_stopping_the_run_do_not_run_the_handler()
    {
        var (stopped, context, _) = await RunAsync([Counter(), Cmd("stoptask"), Handler([], Count())], engine: CreateEngine(new StopTaskExecutor()));
        Assert.Equal(ExecutionStatus.Completed, stopped.Status);
        Assert.Equal(0m, context.GetVariable("c"));

        using var cancel = new CancellationTokenSource(TimeSpan.FromMilliseconds(200));
        var (cancelled, cancelledContext, _) = await RunAsync(
            [Counter(), Cmd("delay", P("seconds", "30")), Handler([], Count())],
            cancellationToken: cancel.Token);
        Assert.Equal(ExecutionStatus.Cancelled, cancelled.Status);
        Assert.Equal(0m, cancelledContext.GetVariable("c"));
    }

    [Fact]
    public async Task A_disabled_handler_does_not_run()
    {
        var handler = new CommandNode { Id = "off", Type = "onerror", Disabled = true, Body = [Count()] };
        var (result, context, _) = await RunAsync([Counter(), Fail(), handler]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(0m, context.GetVariable("c"));
    }

    [Fact]
    public async Task A_called_task_runs_its_own_handler_and_the_error_goes_on_to_the_caller()
    {
        ExecutionEngine? engine = null;
        var child = new ResolvedTask("Child",
        [
            Fail("child broke"),
            Handler([P("error", "childError")], Cmd("log", P("message", "child handler: $childError.Message$"))),
        ]);
        engine = CreateEngine(new RunTaskExecutor(() => engine!, new InMemoryTaskResolver([child])));

        var (result, context, log) = await RunAsync(
        [
            Cmd("runtask", P("name", "Child")),
            Handler([P("error", "err")], Cmd("set", P("name", "why"), P("value", "$err.Message$"))),
        ], engine: engine);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains(log.Messages(ExecutionLogLevel.Info), message => message == "child handler: child broke");
        Assert.Equal("Task 'Child' failed at line " + child.Commands[0].Line + ": child broke", context.GetVariable("why"));
    }

    [Fact]
    public async Task A_called_task_whose_handler_completes_returns_normally()
    {
        ExecutionEngine? engine = null;
        var child = new ResolvedTask("Child", [Fail("child broke"), Handler([P("then", "complete")])]);
        engine = CreateEngine(new RunTaskExecutor(() => engine!, new InMemoryTaskResolver([child])));

        var (result, context, _) = await RunAsync([Counter(), Cmd("runtask", P("name", "Child")), Count(), Handler([], Count(), Count())], engine: engine);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(1m, context.GetVariable("c"));
    }

    [Fact]
    public async Task The_debugger_stops_at_the_original_error_then_the_handler_runs()
    {
        var failing = Fail();
        var inHandler = Cmd("set", P("name", "handled"), P("value", "yes"));
        var stops = new List<(string Reason, string CommandId)>();
        ExecutionDebugger? debugger = null;
        debugger = new ExecutionDebugger([inHandler.Id], pauseOnError: true)
        {
            Paused = pause =>
            {
                stops.Add((pause.Reason, pause.Command.Id));
                debugger!.Apply(DebugAction.Continue);
            },
        };
        var context = new TaskExecutionContext(new CollectingSink()) { Debugger = debugger };
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));

        var result = await CreateEngine().RunAsync([failing, Handler([], inHandler)], context, timeout.Token);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal([("error", failing.Id), ("breakpoint", inHandler.Id)], stops);
        Assert.Equal("yes", context.GetVariable("handled"));
    }

    // ─── --onerror:continue ───

    [Fact]
    public async Task Continue_logs_the_failure_and_goes_on_with_the_next_command()
    {
        var broken = new FlakyExecutor { FailuresBeforeSuccess = int.MaxValue };
        var flaky = Cmd("flaky", P("onerror", "continue"), P("errorto", "problem"));
        var (result, context, log) = await RunAsync([Counter(), flaky, Count()], engine: CreateEngine(broken));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(1m, context.GetVariable("c"));
        var problem = (IDictionary<string, object?>)context.GetVariable("problem")!;
        Assert.Equal("flaky failure 1", problem["Message"]);
        Assert.Equal((decimal)flaky.Line!, problem["CommandLine"]);
        Assert.Equal("flaky", problem["CommandType"]);
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.Contains("--onerror:continue") && message.Contains("flaky failure 1"));
    }

    [Fact]
    public async Task Continue_still_retries_first()
    {
        var once = new FlakyExecutor { FailuresBeforeSuccess = 1 };
        var (worked, context, _) = await RunAsync(
            [Cmd("set", P("name", "problem"), P("value", "old")), Cmd("flaky", P("retry", "2"), P("retryinterval", "0"), P("onerror", "continue"), P("errorto", "problem"))],
            engine: CreateEngine(once));
        Assert.Equal(ExecutionStatus.Completed, worked.Status);
        Assert.Equal(2, once.Calls);
        // It went through: no error to keep.
        Assert.Null(context.GetVariable("problem"));

        var broken = new FlakyExecutor { FailuresBeforeSuccess = int.MaxValue };
        var (gaveUp, _, _) = await RunAsync([Cmd("flaky", P("retry", "2"), P("retryinterval", "0"), P("onerror", "continue"))], engine: CreateEngine(broken));
        Assert.Equal(ExecutionStatus.Completed, gaveUp.Status);
        Assert.Equal(3, broken.Calls);
    }

    [Fact]
    public async Task Stop_is_the_usual_behaviour_and_an_unknown_value_fails()
    {
        var broken = new FlakyExecutor { FailuresBeforeSuccess = int.MaxValue };
        var (stopped, _, _) = await RunAsync([Cmd("flaky", P("onerror", "stop"))], engine: CreateEngine(broken));
        Assert.Equal(ExecutionStatus.Failed, stopped.Status);

        var (unknown, _, _) = await RunAsync([Cmd("log", P("message", "x"), P("onerror", "ignore"))]);
        Assert.Equal(ExecutionStatus.Failed, unknown.Status);
        Assert.Contains("Unknown --onerror 'ignore'", unknown.Error!.Message);
    }

    [Fact]
    public async Task Continue_does_not_apply_to_blocks()
    {
        var (result, _, _) = await RunAsync([Block("step", [P("onerror", "continue")], [Fail()])]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
    }

    [Fact]
    public async Task Continue_on_a_called_task_goes_on_after_its_failure()
    {
        ExecutionEngine? engine = null;
        var child = new ResolvedTask("Child", [Fail("child broke")]);
        engine = CreateEngine(new RunTaskExecutor(() => engine!, new InMemoryTaskResolver([child])));

        var (result, context, _) = await RunAsync([Counter(), Cmd("runtask", P("name", "Child"), P("onerror", "continue"), P("errorto", "err")), Count()], engine: engine);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(1m, context.GetVariable("c"));
        Assert.Contains("child broke", (string)((IDictionary<string, object?>)context.GetVariable("err")!)["Message"]!);
    }

    [Fact]
    public async Task The_debugger_does_not_stop_at_an_error_the_command_continues_after()
    {
        var broken = new FlakyExecutor { FailuresBeforeSuccess = int.MaxValue };
        var stops = new List<string>();
        ExecutionDebugger? debugger = null;
        debugger = new ExecutionDebugger([], pauseOnError: true)
        {
            Paused = pause =>
            {
                stops.Add(pause.Reason);
                debugger!.Apply(DebugAction.Continue);
            },
        };
        var context = new TaskExecutionContext(new CollectingSink()) { Debugger = debugger };

        var result = await CreateEngine(broken).RunAsync([Cmd("flaky", P("onerror", "continue"))], context, CancellationToken.None);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Empty(stops);
    }
}
