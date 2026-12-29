using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public class TaskControlTests
{
    private sealed class FakeControlClient : ITaskControlClient
    {
        public List<(TaskControlAction Action, string Task, string? Message)> Calls { get; } = [];

        public Task<int> ControlAsync(TaskControlAction action, string task, string? message, CancellationToken cancellationToken)
        {
            if (task == "Missing") throw new InvalidOperationException("Task 'Missing' not found");
            Calls.Add((action, task, message));
            return Task.FromResult(2);
        }
    }

    private static ExecutionEngine Engine(ITaskControlClient? client = null, params ResolvedTask[] tasks)
    {
        ExecutionEngine? engine = null;
        engine = CreateEngine(
            new StopTaskExecutor(client), new PauseTaskExecutor(client), new ResumeTaskExecutor(client),
            new RunTaskExecutor(() => engine!, new InMemoryTaskResolver(tasks)));
        return engine;
    }

    private static CommandNode Trace(string text) => Cmd("variable", P("action", "add"), P("name", "trace"), P("value", text));

    private static CommandNode NewTrace() => Cmd("set", P("name", "trace"), P("type", "list"), P("value", "[]"));

    [Fact]
    public async Task Stoptask_ends_the_run_successfully_after_finally_and_catch_does_not_see_it()
    {
        var (result, context, log) = await RunAsync(
        [
            Cmd("output", P("name", "status"), P("type", "string")),
            NewTrace(),
            Cmd("set", P("name", "status"), P("type", "string"), P("value", "early")),
            Block("try", [], [Trace("try"), Cmd("stoptask", P("message", "Nothing to do today")), Trace("after stop")],
                Clause("catch", [], Trace("catch")),
                Clause("finally", [], Trace("finally"))),
            Trace("after try"),
        ], engine: Engine());

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(["try", "finally"], (List<object?>)context.GetVariable("trace")!);
        Assert.Equal("early", result.Outputs["status"]);
        Assert.Contains("Stopped by stoptask: Nothing to do today", log.Messages(ExecutionLogLevel.Info));
    }

    [Fact]
    public async Task Stoptask_in_a_called_task_stops_the_whole_run_or_only_that_task()
    {
        var wholeRun = new ResolvedTask("StopAll", [Cmd("stoptask")]);
        var taskOnly = new ResolvedTask("Return", [Cmd("output", P("name", "answer"), P("type", "number")), Cmd("set", P("name", "answer"), P("type", "number"), P("value", "42")), Cmd("stoptask", P("scope", "task")), Cmd("set", P("name", "answer"), P("value", "0"))]);
        var engine = Engine(null, wholeRun, taskOnly);

        var (stopped, stoppedContext, _) = await RunAsync([NewTrace(), Cmd("runtask", P("name", "StopAll")), Trace("after call")], engine: engine);
        Assert.Equal(ExecutionStatus.Completed, stopped.Status);
        Assert.Empty((List<object?>)stoppedContext.GetVariable("trace")!);

        var (returned, returnedContext, _) = await RunAsync([NewTrace(), Cmd("runtask", P("name", "Return"), P("answerTo", "answer")), Trace("after call")], engine: engine);
        Assert.Equal(ExecutionStatus.Completed, returned.Status);
        Assert.Equal(42m, returnedContext.GetVariable("answer"));
        Assert.Equal(["after call"], (List<object?>)returnedContext.GetVariable("trace")!);

        var (bad, _, _) = await RunAsync([Cmd("stoptask", P("scope", "everything"))], engine: engine);
        Assert.Contains("Unknown --scope 'everything'", bad.Error!.Message);
    }

    [Fact]
    public async Task Pausetask_waits_until_resumed_and_reports_the_message()
    {
        var context = new TaskExecutionContext(new CollectingSink());
        var changes = new List<(bool Paused, string? Message)>();
        context.Control.Changed += (paused, message) => changes.Add((paused, message));
        var run = Engine().RunAsync([NewTrace(), Cmd("pausetask", P("message", "Check the invoice")), Trace("resumed")], context, CancellationToken.None);

        await WaitUntilAsync(() => context.Control.IsPaused);
        Assert.Equal("Check the invoice", context.Control.Message);
        await Task.Delay(100);
        Assert.False(run.IsCompleted);
        Assert.True(context.Control.Resume());

        Assert.Equal(ExecutionStatus.Completed, (await run).Status);
        Assert.Equal(["resumed"], (List<object?>)context.GetVariable("trace")!);
        Assert.Equal([(true, "Check the invoice"), (false, null)], changes);
    }

    [Fact]
    public async Task Pausetask_goes_on_by_itself_after_the_timeout()
    {
        var started = DateTime.UtcNow;
        var (result, context, log) = await RunAsync([Cmd("pausetask", P("timeout", "0.3"))], engine: Engine());
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.False(context.Control.IsPaused);
        Assert.True(DateTime.UtcNow - started >= TimeSpan.FromMilliseconds(250));
        Assert.Contains(log.Messages(ExecutionLogLevel.Info), message => message.StartsWith("Resumed after 0.3 s"));
    }

    [Fact]
    public async Task Cancelling_a_paused_run_cancels_it()
    {
        using var cancel = new CancellationTokenSource();
        var context = new TaskExecutionContext(new CollectingSink());
        var run = Engine().RunAsync([Cmd("pausetask")], context, cancel.Token);
        await WaitUntilAsync(() => context.Control.IsPaused);
        cancel.Cancel();
        Assert.Equal(ExecutionStatus.Cancelled, (await run).Status);
    }

    [Fact]
    public async Task With_a_name_the_commands_control_another_task_through_the_server()
    {
        var client = new FakeControlClient();
        var (result, context, _) = await RunAsync(
        [
            Cmd("stoptask", P("name", "Import"), P("message", "Replaced"), P("output", "stopped")),
            Cmd("pausetask", P("name", "Finance/Export"), P("output", "paused")),
            Cmd("resumetask", P("name", "Finance/Export")),
            Cmd("log", P("message", "still running")),
        ], engine: Engine(client));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal([(TaskControlAction.Stop, "Import", "Replaced"), (TaskControlAction.Pause, "Finance/Export", null), (TaskControlAction.Resume, "Finance/Export", null)], client.Calls);
        Assert.Equal(2m, context.GetVariable("stopped"));
        Assert.Equal(2m, context.GetVariable("paused"));

        var (missing, _, _) = await RunAsync([Cmd("stoptask", P("name", "Missing"))], engine: Engine(client));
        Assert.Equal("Task 'Missing' not found", missing.Error!.Message);
        var (offline, _, _) = await RunAsync([Cmd("resumetask", P("name", "Import"))], engine: Engine());
        Assert.Contains("needs a connection to the Botream server", offline.Error!.Message);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        var until = DateTime.UtcNow.AddSeconds(5);
        while (!condition())
        {
            if (DateTime.UtcNow > until) throw new TimeoutException("The condition never became true");
            await Task.Delay(10);
        }
    }
}
