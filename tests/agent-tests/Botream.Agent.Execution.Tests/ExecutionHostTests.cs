using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

public sealed class ExecutionHostTests
{
    /// <summary>Records emitted events; every emit is acknowledged.</summary>
    private sealed class FakeChannel : IAgentChannel
    {
        public ConcurrentQueue<(string Event, JsonElement Payload)> Sent { get; } = new();

        public TaskCompletionSource<JsonElement> Completed { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<bool> EmitAsync(string eventName, object payload, CancellationToken cancellationToken)
        {
            var json = JsonSerializer.SerializeToElement(payload);
            Sent.Enqueue((eventName, json));
            if (eventName == AgentEvents.Complete) Completed.TrySetResult(json);
            return Task.FromResult(true);
        }
    }

    /// <summary>The real DI setup the agent hosts use, so runtask resolution is covered too.</summary>
    private static ExecutionHost CreateHost()
    {
        var services = new ServiceCollection().AddLogging();
        services.AddBotreamAgentHost(new AgentSettingsStore(Path.Combine(Path.GetTempPath(), $"botream-host-{Guid.NewGuid():N}.json")));
        var provider = services.BuildServiceProvider();
        return new ExecutionHost(provider.GetRequiredService<ExecutionEngine>(), new AgentActivityLog(), NullLogger<ExecutionHost>.Instance);
    }

    private static JsonElement Payload(string id, object[] commands, object? inputs = null, object[]? tasks = null) =>
        JsonSerializer.SerializeToElement(new { executionId = id, taskName = "Main", commands, inputs = inputs ?? new { }, tasks = tasks ?? [] });

    private static object Cmd(string id, string type, object parameters, int line) => new { id, type, @params = parameters, line };

    [Fact]
    public async Task Runs_a_bundle_and_reports_status_logs_and_outputs_in_order()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        var child = new { name = "Child", commands = new[] { Cmd("c1", "input", new { name = "x", type = "number" }, 1), Cmd("c2", "output", new { name = "y", type = "number" }, 2), Cmd("c3", "set", new { name = "y", value = "$x$" }, 3) } };
        var accepted = host.TryStart(Payload("7", [
            Cmd("m1", "input", new { name = "who", type = "string" }, 1),
            Cmd("m2", "output", new { name = "result", type = "number" }, 2),
            Cmd("m3", "log", new { message = "Hi $who$" }, 3),
            Cmd("m4", "runtask", new { name = "Child", x = "5", yTo = "result" }, 4),
        ], new { who = "Ali" }, [child]), channel);

        Assert.True(accepted);
        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Completed", complete.GetProperty("status").GetString());
        Assert.Equal(5m, complete.GetProperty("outputs").GetProperty("result").GetDecimal());

        var events = channel.Sent.Select(sent => sent.Event).ToList();
        Assert.Equal(AgentEvents.Status, events[0]);
        Assert.Equal(AgentEvents.Complete, events[^1]);
        var messages = channel.Sent.Where(sent => sent.Event == AgentEvents.Log)
            .SelectMany(sent => sent.Payload.GetProperty("entries").EnumerateArray())
            .Select(entry => entry.GetProperty("message").GetString())
            .ToList();
        Assert.Equal("Hi Ali", messages[0]);
        Assert.Contains("Calling task 'Child'", messages);
    }

    [Fact]
    public async Task Rejects_a_second_task_while_busy_and_can_cancel()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        Assert.True(host.TryStart(Payload("1", [Cmd("d", "delay", new { seconds = "30" }, 1)]), channel));
        Assert.False(host.TryStart(Payload("2", [Cmd("l", "log", new { message = "x" }, 1)]), channel));
        Assert.False(host.Cancel("unknown"));

        Assert.True(host.Cancel("1"));
        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Cancelled", complete.GetProperty("status").GetString());
        Assert.Null(host.Current);
        Assert.Equal(Core.Models.ExecutionStatus.Cancelled, Assert.Single(host.Recent).Status);
    }

    [Fact]
    public void Rejects_invalid_payloads()
    {
        var host = CreateHost();
        Assert.False(host.TryStart(JsonSerializer.SerializeToElement(new { taskName = "No id" }), new FakeChannel()));
        Assert.Null(host.Current);
    }

    [Fact]
    public async Task Pauses_between_commands_reports_progress_and_resumes()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        // Lines: 1 log, 2 loop, 3 delay, 4 endloop, 5 log
        Assert.True(host.TryStart(Payload("9", [
            Cmd("a", "log", new { message = "start" }, 1),
            new { id = "b", type = "loop", @params = new { type = "range", from = "1", to = "3", variable = "i" }, line = 2, body = new[] { Cmd("c", "delay", new { milliseconds = "150" }, 3) } },
            Cmd("d", "log", new { message = "done" }, 5),
        ]), channel));

        // Wait until the loop body runs rather than sleeping a fixed time (keeps the test stable on busy machines).
        for (var i = 0; i < 200 && host.Progress?.Line != 3; i++) await Task.Delay(10);
        Assert.True(host.Pause());
        Assert.False(host.Pause());
        var paused = host.Progress!;
        Assert.True(paused.IsPaused);
        Assert.Equal(5, paused.TotalLines);
        Assert.Equal(3, paused.Line);
        Assert.Equal("Delay · 150 ms", paused.Command);

        // While paused nothing finishes, however long the remaining commands would take.
        await Task.Delay(600);
        Assert.False(channel.Completed.Task.IsCompleted);

        Assert.True(host.Resume());
        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Completed", complete.GetProperty("status").GetString());
        var messages = channel.Sent.Where(sent => sent.Event == AgentEvents.Log)
            .SelectMany(sent => sent.Payload.GetProperty("entries").EnumerateArray())
            .Select(entry => entry.GetProperty("message").GetString())
            .ToList();
        Assert.Contains("Paused by the user on the agent", messages);
        Assert.Contains("Resumed by the user on the agent", messages);
        Assert.Null(host.Progress);
    }

    [Fact]
    public async Task Global_values_reach_every_task_of_the_run_with_their_types()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        var child = new { name = "Child", commands = new[] { Cmd("c1", "output", new { name = "folder", type = "string" }, 1), Cmd("c2", "set", new { name = "folder", value = "$Global.InvoiceFolder$" }, 2) } };
        var payload = JsonSerializer.SerializeToElement(new
        {
            executionId = "12",
            taskName = "Main",
            commands = new object[]
            {
                Cmd("m1", "output", new { name = "total", type = "number" }, 1),
                Cmd("m2", "output", new { name = "first", type = "string" }, 2),
                Cmd("m3", "output", new { name = "folder", type = "string" }, 3),
                Cmd("m4", "set", new { name = "total", type = "number", value = "$Global.Limit$" }, 4),
                Cmd("m5", "variable", new { action = "increment", name = "total", by = "1" }, 5),
                Cmd("m6", "set", new { name = "first", type = "string", value = "$Global.Mails[0]$" }, 6),
                Cmd("m7", "runtask", new { name = "Child", folderTo = "folder" }, 7),
                Cmd("m8", "log", new { message = "$Global.Broken$" }, 8),
            },
            inputs = new { },
            tasks = new[] { child },
            variableSyntax = 3,
            globals = new[]
            {
                new { name = "Limit", type = "number", value = "41" },
                new { name = "Mails", type = "list", value = "[\"a@x.com\", \"b@x.com\"]" },
                new { name = "InvoiceFolder", type = "string", value = @"C:\In" },
                new { name = "Broken", type = "list", value = "[not json" },
            },
        });
        Assert.True(host.TryStart(payload, channel));

        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Completed", complete.GetProperty("status").GetString());
        var outputs = complete.GetProperty("outputs");
        Assert.Equal(42m, outputs.GetProperty("total").GetDecimal());
        Assert.Equal("a@x.com", outputs.GetProperty("first").GetString());
        Assert.Equal(@"C:\In", outputs.GetProperty("folder").GetString());
        var messages = channel.Sent.Where(sent => sent.Event == AgentEvents.Log)
            .SelectMany(sent => sent.Payload.GetProperty("entries").EnumerateArray())
            .Select(entry => entry.GetProperty("message").GetString())
            .ToList();
        Assert.Contains(messages, message => message!.StartsWith("Global value 'Broken' is not a valid list; it is used as text"));
        Assert.Contains("[not json", messages);
    }

    [Fact]
    public async Task Pausetask_reports_the_pause_to_the_server_and_a_resume_from_the_server_goes_on()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        Assert.True(host.TryStart(Payload("11", [Cmd("a", "pausetask", new { message = "Check the invoice" }, 1), Cmd("b", "log", new { message = "after" }, 2)]), channel));

        for (var i = 0; i < 300 && host.Progress?.IsPaused != true; i++) await Task.Delay(10);
        Assert.Equal("Check the invoice", host.Progress!.PauseMessage);
        Assert.False(host.SetPausedFromServer(JsonSerializer.SerializeToElement(new { executionId = "other" }), paused: false));
        Assert.True(host.SetPausedFromServer(JsonSerializer.SerializeToElement(new { executionId = "11", by = "admin" }), paused: false));

        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Completed", complete.GetProperty("status").GetString());
        var pauses = channel.Sent.Where(sent => sent.Event == AgentEvents.Paused).Select(sent => sent.Payload).ToList();
        Assert.Equal(2, pauses.Count);
        Assert.True(pauses[0].GetProperty("paused").GetBoolean());
        Assert.Equal("Check the invoice", pauses[0].GetProperty("message").GetString());
        Assert.False(pauses[1].GetProperty("paused").GetBoolean());
        var messages = channel.Sent.Where(sent => sent.Event == AgentEvents.Log)
            .SelectMany(sent => sent.Payload.GetProperty("entries").EnumerateArray())
            .Select(entry => entry.GetProperty("message").GetString())
            .ToList();
        Assert.Contains("Resumed by admin", messages);
        // The report reaches the server before the run completes.
        var events = channel.Sent.Select(sent => sent.Event).ToList();
        Assert.True(events.LastIndexOf(AgentEvents.Paused) < events.IndexOf(AgentEvents.Complete));
    }

    [Fact]
    public async Task Stopping_a_paused_task_cancels_it()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        Assert.True(host.TryStart(Payload("10", [Cmd("a", "delay", new { milliseconds = "500" }, 1), Cmd("b", "log", new { message = "never" }, 2)]), channel));
        // The run starts on its own thread; pausing is possible once it has (as in the test above).
        for (var i = 0; i < 200 && host.Progress is null; i++) await Task.Delay(10);
        Assert.True(host.Pause());
        Assert.True(host.Cancel("10"));
        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Cancelled", complete.GetProperty("status").GetString());
    }

    private static async Task<JsonElement> NextDebugState(FakeChannel channel, int index)
    {
        for (var i = 0; i < 500; i++)
        {
            var states = channel.Sent.Where(sent => sent.Event == AgentEvents.DebugState).Select(sent => sent.Payload).ToList();
            if (states.Count > index) return states[index];
            await Task.Delay(10);
        }
        throw new TimeoutException($"No debug state #{index}");
    }

    private static JsonElement DebugCommand(string id, string? action, string[]? breakpoints = null) =>
        JsonSerializer.SerializeToElement(new Dictionary<string, object?> { ["executionId"] = id, ["action"] = action, ["breakpoints"] = breakpoints });

    [Fact]
    public async Task Debug_runs_stop_at_breakpoints_report_variables_and_follow_the_ide()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        var payload = JsonSerializer.SerializeToElement(new
        {
            executionId = "11",
            taskName = "Main",
            commands = new[]
            {
                Cmd("a", "set", new { name = "total", type = "number", value = "42" }, 1),
                Cmd("b", "log", new { message = "one" }, 2),
                Cmd("c", "log", new { message = "two" }, 3),
            },
            inputs = new { },
            tasks = Array.Empty<object>(),
            debug = new { breakpoints = new[] { "b" }, pauseOnError = true },
        });
        Assert.True(host.TryStart(payload, channel));

        var stop = await NextDebugState(channel, 0);
        Assert.Equal("Paused", stop.GetProperty("state").GetString());
        Assert.Equal("breakpoint", stop.GetProperty("reason").GetString());
        Assert.Equal("b", stop.GetProperty("commandId").GetString());
        Assert.Equal(2, stop.GetProperty("line").GetInt32());
        Assert.Equal(42m, stop.GetProperty("variables").GetProperty("total").GetDecimal());
        Assert.True(host.Progress!.IsPaused);

        Assert.False(host.Debug(DebugCommand("other", "continue")));
        Assert.True(host.Debug(DebugCommand("11", "stepOver")));
        Assert.Equal("Running", (await NextDebugState(channel, 1)).GetProperty("state").GetString());
        var step = await NextDebugState(channel, 2);
        Assert.Equal(("step", "c"), (step.GetProperty("reason").GetString(), step.GetProperty("commandId").GetString()));

        Assert.True(host.Debug(DebugCommand("11", null, [])));   // clear the breakpoints
        Assert.True(host.Debug(DebugCommand("11", "continue")));
        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Completed", complete.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Resume_on_the_agent_continues_a_stopped_debug_run()
    {
        var host = CreateHost();
        var channel = new FakeChannel();
        Assert.True(host.TryStart(JsonSerializer.SerializeToElement(new
        {
            executionId = "12",
            taskName = "Main",
            commands = new[] { Cmd("a", "log", new { message = "one" }, 1) },
            inputs = new { },
            tasks = Array.Empty<object>(),
            debug = new { breakpoints = new[] { "a" } },
        }), channel));
        await NextDebugState(channel, 0);

        Assert.True(host.Resume());
        var complete = await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal("Completed", complete.GetProperty("status").GetString());
    }

    [Fact]
    public void Describes_commands_and_counts_dsl_lines()
    {
        var commands = Core.Models.CommandTree.Parse("""
            [
              { "id": "1", "type": "browser", "params": { "action": "navigate", "url": "https://example.com" } },
              { "id": "2", "type": "if", "params": { "condition": "$a$ > 1" },
                "body": [ { "id": "3", "type": "log", "params": { "message": "yes" } } ],
                "branches": [ { "id": "4", "type": "else", "params": {}, "body": [ { "id": "5", "type": "log", "params": { "message": "no" } } ] } ] },
              { "id": "6", "type": "excel", "params": { "action": "readcell", "session": "Orders", "row": "2", "col": "B" } }
            ]
            """);
        Assert.Equal(7, CommandDescriber.CountLines(commands)); // browser, if, log, else, log, endif, excel
        Assert.Equal("Browser · Navigate · https://example.com", CommandDescriber.Describe(commands[0]));
        Assert.Equal("If · $a$ > 1", CommandDescriber.Describe(commands[1]));
        Assert.Equal("Excel · Readcell · Orders", CommandDescriber.Describe(commands[2]));
    }
}