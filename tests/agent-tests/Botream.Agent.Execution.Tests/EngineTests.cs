using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public class EngineTests
{
    [Fact]
    public async Task Log_interpolates_variables_and_uses_the_level()
    {
        var (result, _, log) = await RunAsync(
        [
            Cmd("set", P("name", "user"), P("type", "record")),
            Cmd("variable", P("action", "addkey"), P("name", "user"), P("key", "Name"), P("value", "Ali")),
            Cmd("set", P("name", "items"), P("type", "list")),
            Cmd("variable", P("action", "add"), P("name", "items"), P("value", "a")),
            Cmd("log", P("message", "Hello $user.Name$, first: $items[0]$, count: $items.Count$"), P("level", "warning")),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal("Hello Ali, first: a, count: 1", Assert.Single(log.Messages(ExecutionLogLevel.Warning)));
    }

    [Fact]
    public async Task Disabled_commands_and_blocks_are_skipped()
    {
        static CommandNode Off(CommandNode node) => new()
        {
            Id = node.Id, Type = node.Type, Line = node.Line, Params = node.Params, Body = node.Body, Branches = node.Branches, Disabled = true,
        };
        var (result, _, log) = await RunAsync(
        [
            Cmd("log", P("message", "one")),
            Off(Cmd("log", P("message", "skipped"))),
            Off(Block("loop", [P("type", "range"), P("from", "1"), P("to", "2"), P("variable", "i")], [Cmd("log", P("message", "in loop"))])),
            Cmd("log", P("message", "two")),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(["one", "two"], log.Messages(ExecutionLogLevel.Info));
    }

    [Fact]
    public async Task Steps_run_their_commands_and_let_break_reach_the_loop()
    {
        var (result, _, log) = await RunAsync(
        [
            Block("step", [P("description", "Greet")], [Cmd("log", P("message", "hello"))]),
            Block("loop", [P("type", "range"), P("from", "1"), P("to", "5"), P("variable", "i")],
            [
                Block("step", [], [
                    Block("if", [P("condition", "$i$=3")], [Cmd("break")]),
                    Cmd("log", P("message", "row $i$")),
                ]),
            ]),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(["hello", "row 1", "row 2"], log.Messages(ExecutionLogLevel.Info));
    }

    [Fact]
    public async Task Set_converts_types_and_reassignment_keeps_the_type()
    {
        var (_, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "count"), P("type", "number"), P("value", "5")),
            Cmd("set", P("name", "count"), P("value", "7.5")),
            Cmd("set", P("name", "ok"), P("type", "boolean"), P("value", "true")),
            Cmd("set", P("name", "win"), P("type", "window"), P("path", "C:\\Windows\\notepad.exe"), P("title", "*Notepad*")),
        ]);

        Assert.Equal(7.5m, context.GetVariable("count"));
        Assert.Equal(true, context.GetVariable("ok"));
        Assert.Equal("*Notepad*", ((Dictionary<string, object?>)context.GetVariable("win")!)["Title"]);
    }

    [Theory]
    [InlineData("5", "big")]
    [InlineData("2", "medium")]
    [InlineData("0", "small")]
    public async Task If_elseif_else_picks_the_first_matching_branch(string value, string expected)
    {
        var (_, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "n"), P("type", "number"), P("value", value)),
            Block("if", [P("condition", "$n$ > 3")], [Cmd("set", P("name", "size"), P("value", "big"))],
                Clause("elseif", [P("type", "number"), P("left", "$n$"), P("operator", ">="), P("right", "1")], Cmd("set", P("name", "size"), P("value", "medium"))),
                Clause("else", [], Cmd("set", P("name", "size"), P("value", "small")))),
        ]);

        Assert.Equal(expected, context.GetVariable("size"));
    }

    [Fact]
    public async Task Range_loop_supports_break_and_continue()
    {
        var (_, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "sum"), P("type", "number"), P("value", "0")),
            Block("loop", [P("type", "range"), P("from", "1"), P("to", "10"), P("variable", "i")],
            [
                Block("if", [P("condition", "$i$ = 3")], [Cmd("continue")]),
                Block("if", [P("condition", "$i$ > 5")], [Cmd("break")]),
                Cmd("variable", P("action", "add"), P("name", "sum"), P("value", "$i$")),
            ]),
        ]);

        Assert.Equal(1m + 2 + 4 + 5, context.GetVariable("sum"));
    }

    [Fact]
    public async Task List_loop_iterates_items_and_condition_loop_runs_while_true()
    {
        var (_, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "names"), P("type", "list")),
            Cmd("variable", P("action", "add"), P("name", "names"), P("value", "x")),
            Cmd("variable", P("action", "add"), P("name", "names"), P("value", "y")),
            Block("loop", [P("type", "list"), P("list", "$names$"), P("variable", "item")], [Cmd("log", P("message", "item $item$"))]),
            Cmd("set", P("name", "c"), P("type", "number"), P("value", "0")),
            Block("loop", [P("type", "condition"), P("condition", "$c$ < 3")], [Cmd("variable", P("action", "increment"), P("name", "c"))]),
        ]);

        Assert.Equal(["item x", "item y"], log.Messages(ExecutionLogLevel.Info));
        Assert.Equal(3m, context.GetVariable("c"));
    }

    [Fact]
    public async Task Eachfile_loop_exposes_file_records()
    {
        var folder = Directory.CreateTempSubdirectory().FullName;
        File.WriteAllText(Path.Combine(folder, "b.xlsx"), "12345");
        File.WriteAllText(Path.Combine(folder, "a.xlsx"), "1");
        File.WriteAllText(Path.Combine(folder, "skip.txt"), "");

        var (_, _, log) = await RunAsync(
        [
            Block("loop", [P("type", "eachfile"), P("folder", folder), P("filter", "*.xlsx"), P("variable", "file")],
                [Cmd("log", P("message", "$file.NameWithoutExtension$ $file.Extension$ $file.Size$"))]),
        ]);

        Assert.Equal(["a .xlsx 1", "b .xlsx 5"], log.Messages(ExecutionLogLevel.Info));
        Directory.Delete(folder, true);
    }

    private static CommandNode Divide(string name) => Cmd("variable", P("action", "divide"), P("name", name), P("value", "0"));

    private static CommandNode Add(string list, string value) => Cmd("variable", P("action", "add"), P("name", list), P("value", value));

    [Fact]
    public async Task Finally_runs_after_success_and_after_a_handled_error()
    {
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "1")),
            Cmd("set", P("name", "trace"), P("type", "list")),
            Block("try", [], [Add("trace", "try")], Clause("finally", [], Add("trace", "finally 1"))),
            Block("try", [], [Divide("n"), Add("trace", "never")],
                Clause("catch", [], Add("trace", "catch")),
                Clause("finally", [], Add("trace", "finally 2"))),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(["try", "finally 1", "catch", "finally 2"], (List<object?>)context.GetVariable("trace")!);
    }

    [Fact]
    public async Task Without_catch_finally_runs_and_the_error_goes_on()
    {
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "1")),
            Cmd("set", P("name", "trace"), P("type", "list")),
            Block("try", [], [
                Block("try", [], [Divide("n")], Clause("finally", [], Add("trace", "inner finally"))),
                Add("trace", "never"),
            ], Clause("catch", [P("errormessage", "why")], Add("trace", "outer catch"))),
            Block("try", [], [Divide("n")], Clause("catch", [], Divide("n")), Clause("finally", [], Add("trace", "finally after failing catch"))),
        ]);

        Assert.Equal(ExecutionStatus.Failed, result.Status); // the catch itself failed; finally still ran
        Assert.Equal(["inner finally", "outer catch", "finally after failing catch"], (List<object?>)context.GetVariable("trace")!);
        Assert.Equal("Division by zero", context.GetVariable("why"));
    }

    [Fact]
    public async Task Finally_runs_when_break_leaves_the_loop()
    {
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "trace"), P("type", "list")),
            Block("loop", [P("type", "range"), P("from", "1"), P("to", "3"), P("variable", "i")], [
                Block("try", [], [Cmd("break")], Clause("finally", [], Add("trace", "closed $i$"))),
            ]),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(["closed 1"], (List<object?>)context.GetVariable("trace")!);
    }

    [Fact]
    public async Task Try_catch_exposes_error_details_and_catch_variables()
    {
        var failing = Cmd("variable", P("action", "divide"), P("name", "n"), P("value", "0"));
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "1")),
            Block("try", [], [failing],
                Clause("catch", [P("error", "error"), P("errormessage", "msg"), P("errorline", "line")], Cmd("log", P("message", "Caught $error.Message$ at $error.CommandLine$ ($error.CommandType$)")))),
        ]);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal("Division by zero", context.GetVariable("msg"));
        Assert.Equal((decimal)failing.Line!, context.GetVariable("line"));
        Assert.Equal("variable", ((Dictionary<string, object?>)context.GetVariable("error")!)["CommandType"]);
    }

    [Fact]
    public async Task Catch_without_an_error_variable_declares_none_unless_the_task_is_older()
    {
        CommandNode[] commands =
        [
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "1")),
            Block("try", [], [Cmd("variable", P("action", "divide"), P("name", "n"), P("value", "0"))], Clause("catch", [], Cmd("log", P("message", "handled")))),
        ];
        var (result, context, _) = await RunAsync(commands);
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.False(context.HasVariable("error"));

        // Tasks from servers that still had the built-in $error$ get it filled.
        var legacy = new TaskExecutionContext(new CollectingSink()) { ImplicitErrorVariable = true };
        Assert.Equal(ExecutionStatus.Completed, (await CreateEngine().RunAsync(commands, legacy, CancellationToken.None)).Status);
        Assert.Equal("Division by zero", ((Dictionary<string, object?>)legacy.GetVariable("error")!)["Message"]);
    }

    [Fact]
    public async Task System_variable_is_built_in_and_read_only()
    {
        var context = new TaskExecutionContext(new CollectingSink()) { TaskName = "Invoices", ExecutionId = "run-1", AgentName = "Robot 1" };
        var result = await CreateEngine().RunAsync(
        [
            Cmd("set", P("name", "year"), P("type", "number"), P("value", "$System.Year$")),
            Cmd("set", P("name", "who"), P("type", "string"), P("value", "$System.TaskName$ on $System.Machine$ ($System.AgentName$, $System.ExecutionId$)")),
            Cmd("set", P("name", "lines"), P("type", "string"), P("value", "a$System.NewLine$b")),
            Cmd("set", P("name", "today"), P("type", "datetime"), P("value", "$System.Date$")),
        ], context, CancellationToken.None);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal((decimal)DateTime.Now.Year, context.GetVariable("year"));
        Assert.Equal($"Invoices on {Environment.MachineName} (Robot 1, run-1)", context.GetVariable("who"));
        Assert.Equal($"a{Environment.NewLine}b", context.GetVariable("lines"));
        Assert.Equal(DateTime.Today, ((DateTime)context.GetVariable("today")!).Date);

        var system = (IDictionary<string, object?>)context.GetVariable("System")!;
        Assert.True(system.TryGetValue("TotalRAM", out var ram) && (decimal)ram! > 0);
        Assert.True(Directory.Exists((string)system["TempFolder"]!));

        var (unknown, _, _) = await RunAsync([Cmd("log", P("message", "$System.Nothing$"))]);
        Assert.Equal(ExecutionStatus.Failed, unknown.Status);
        var (assigned, _, _) = await RunAsync([Cmd("set", P("name", "System"), P("value", "x"))]);
        Assert.Equal(ExecutionStatus.Failed, assigned.Status);
    }

    [Fact]
    public async Task Unhandled_errors_fail_the_run_with_the_failing_line()
    {
        var failing = Cmd("log", P("message", "$missing$"));
        var (result, _, log) = await RunAsync([Cmd("comment", P("text", "start")), failing]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(failing.Line, result.Error!.CommandLine);
        Assert.Equal("log", result.Error.CommandType);
        Assert.Contains("'$missing$' is not defined", result.Error.Message);
        Assert.Single(log.Messages(ExecutionLogLevel.Error));
    }

    [Fact]
    public async Task Retry_repeats_a_failing_command()
    {
        var flaky = new FlakyExecutor { FailuresBeforeSuccess = 2 };
        var (result, _, log) = await RunAsync([Cmd("flaky", P("retry", "2"), P("retryinterval", "0"))], engine: CreateEngine(flaky));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(3, flaky.Calls);
        Assert.Equal(2, log.Messages(ExecutionLogLevel.Warning).Count());
    }

    [Fact]
    public async Task Retry_gives_up_after_the_last_attempt()
    {
        var flaky = new FlakyExecutor { FailuresBeforeSuccess = 5 };
        var (result, _, _) = await RunAsync([Cmd("flaky", P("retry", "1"), P("retryinterval", "0"))], engine: CreateEngine(flaky));

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(2, flaky.Calls);
    }

    [Fact]
    public async Task Errors_have_a_type_business_from_throw_system_from_failures()
    {
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "1")),
            Block("try", [], [Cmd("variable", P("action", "divide"), P("name", "n"), P("value", "0"))],
                Clause("catch", [P("error", "error")], Cmd("set", P("name", "first"), P("type", "string"), P("value", "$error.Type$")))),
            Block("try", [], [Cmd("throw", P("message", "No approval"))],
                Clause("catch", [P("error", "error")], Cmd("set", P("name", "second"), P("type", "string"), P("value", "$error.Type$")))),
            Block("try", [], [Cmd("throw", P("message", "Service down"), P("type", "system"))],
                Clause("catch", [P("error", "error")], Cmd("set", P("name", "third"), P("type", "string"), P("value", "$error.Type$")))),
            // A catch for business errors lets a system error pass to the outer catch (finally still runs).
            Block("try", [],
                [
                    Block("try", [], [Cmd("variable", P("action", "divide"), P("name", "n"), P("value", "0"))],
                        Clause("catch", [P("errortype", "business")], Cmd("set", P("name", "wrong"), P("type", "string"), P("value", "handled by the inner catch"))),
                        Clause("finally", [], Cmd("set", P("name", "cleaned"), P("type", "boolean"), P("value", "true")))),
                ],
                Clause("catch", [P("error", "error"), P("errortype", "system")], Cmd("set", P("name", "outer"), P("type", "string"), P("value", "$error.Message$ ($error.Type$)")))),
            // Re-throwing without a message keeps the caught type.
            Block("try", [], [Block("try", [], [Cmd("throw", P("message", "Rule"), P("type", "business"))], Clause("catch", [], Cmd("throw")))],
                Clause("catch", [P("error", "error")], Cmd("set", P("name", "kept"), P("type", "string"), P("value", "$error.Type$")))),
            Cmd("throw", P("message", "Stop here")),
        ]);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(ErrorType.Business, result.Error!.Type);
        Assert.Equal("System", context.GetVariable("first"));
        Assert.Equal("Business", context.GetVariable("second"));
        Assert.Equal("System", context.GetVariable("third"));
        Assert.False(context.HasVariable("wrong"));
        Assert.Equal(true, context.GetVariable("cleaned"));
        Assert.Equal("Division by zero (System)", context.GetVariable("outer"));
        Assert.Equal("Business", context.GetVariable("kept"));

        var (badType, _, _) = await RunAsync([Cmd("throw", P("message", "x"), P("type", "fatal"))]);
        Assert.Contains("Unknown --type 'fatal'", badType.Error!.Message);
    }

    /// <summary>A web or desktop command that fails with the given problems first.</summary>
    private sealed class ScreenExecutor(string type, params string[] problems) : ICommandExecutor
    {
        public int Calls { get; private set; }

        public string CommandType => type;

        public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
        {
            Calls++;
            if (Calls <= problems.Length) throw new InvalidOperationException(problems[Calls - 1]);
            return Task.CompletedTask;
        }
    }

    [Theory]
    // A page that re-renders or loads while it is used, a file another program holds: once more.
    [InlineData("capture", "settext", "Execution context was destroyed, most likely because of a navigation", 2, true)]
    [InlineData("excel", "read", "The process cannot access the file because it is being used by another process", 2, true)]
    // A click covered for a moment did not happen: once more. After a navigation it may have: not again.
    [InlineData("capture", "click", "Element <div class=\"spinner\"> intercepts pointer events", 2, true)]
    [InlineData("capture", "click", "Execution context was destroyed, most likely because of a navigation", 1, false)]
    // Not found (the timeout already waited) and problems of other commands: no second try.
    [InlineData("capture", "settext", "Timeout 30000ms exceeded waiting for locator", 1, false)]
    [InlineData("restapi", "post", "Connection reset", 1, false)]
    public async Task Screen_and_file_commands_try_once_more_after_a_passing_problem(string type, string action, string problem, int calls, bool completes)
    {
        ExecutionEngine.AutoRetryDelay = TimeSpan.Zero;
        var executor = new ScreenExecutor(type, problem);
        var (result, _, log) = await RunAsync([Cmd(type, P("action", action))], engine: CreateEngine(executor));

        Assert.Equal(calls, executor.Calls);
        Assert.Equal(completes ? ExecutionStatus.Completed : ExecutionStatus.Failed, result.Status);
        if (completes) Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("A passing problem"));
    }

    [Fact]
    public async Task An_explicit_retry_count_replaces_the_automatic_try()
    {
        ExecutionEngine.AutoRetryDelay = TimeSpan.Zero;
        var off = new ScreenExecutor("capture", "Element <div> intercepts pointer events");
        var (result, _, _) = await RunAsync([Cmd("capture", P("action", "click"), P("retry", "0"))], engine: CreateEngine(off));
        Assert.Equal((ExecutionStatus.Failed, 1), (result.Status, off.Calls));

        var more = new ScreenExecutor("capture", "Timeout 30000ms exceeded", "Timeout 30000ms exceeded");
        var (again, _, _) = await RunAsync([Cmd("capture", P("action", "click"), P("retry", "2"), P("retryinterval", "0"))], engine: CreateEngine(more));
        Assert.Equal((ExecutionStatus.Completed, 3), (again.Status, more.Calls));
    }

    [Fact]
    public async Task Retry_does_not_repeat_business_errors()
    {
        // A called task that breaks a rule: trying again changes nothing.
        ExecutionEngine? engine = null;
        var child = new ResolvedTask("Check", [Cmd("throw", P("message", "Invoice already booked"))]);
        var runs = 0;
        var counter = new CountingExecutor(() => runs++);
        engine = CreateEngine(counter, new RunTaskExecutor(() => engine!, new InMemoryTaskResolver([child])));

        var (result, _, log) = await RunAsync(
        [
            Block("try", [], [Cmd("runtask", P("name", "Check"), P("retry", "3"), P("retryinterval", "0"))], Clause("catch", [], Cmd("counting"))),
        ], engine: engine);

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(1, runs);
        Assert.DoesNotContain(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Attempt"));
    }

    private sealed class CountingExecutor(Action onRun) : ICommandExecutor
    {
        public string CommandType => "counting";

        public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
        {
            onRun();
            return Task.CompletedTask;
        }
    }

    private sealed class RecordingPerformance : IPerformanceSink
    {
        public List<PerformanceEntry> Entries { get; } = [];

        public void Write(PerformanceEntry entry) => Entries.Add(entry);
    }

    [Fact]
    public async Task Measured_loops_record_every_round_with_units_and_human_time()
    {
        var sink = new RecordingPerformance();
        var context = new TaskExecutionContext(new CollectingSink()) { Performance = sink };
        var loop = Block("loop", [P("type", "range"), P("from", "1"), P("to", "3"), P("variable", "i"), P("measure", "true"), P("unitcount", "$i$"), P("humanseconds", "30"), P("businessunit", "Finance")],
        [
            Cmd("delay", P("milliseconds", "20")),
            Block("if", [P("condition", "$i$ = 3")], [Cmd("throw", P("message", "third one is bad"))]),
        ]);
        var result = await CreateEngine().RunAsync([loop], context, CancellationToken.None);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(3, sink.Entries.Count);
        Assert.Equal([1, 2, 3], sink.Entries.Select(entry => entry.UnitCount));
        Assert.Equal([30d, 60d, 90d], sink.Entries.Select(entry => entry.HumanSeconds)); // per unit × units
        Assert.All(sink.Entries, entry => Assert.Equal("Finance", entry.BusinessUnit));
        Assert.All(sink.Entries, entry => Assert.Equal(loop.Line, entry.Line));
        Assert.All(sink.Entries.Take(2), entry => Assert.True(entry.Succeeded && entry.CompletedAt - entry.StartedAt >= TimeSpan.FromMilliseconds(15)));
        Assert.False(sink.Entries[2].Succeeded);

        // Not measured: nothing recorded; measured without a sink (no server): nothing breaks.
        sink.Entries.Clear();
        await CreateEngine().RunAsync([Block("loop", [P("type", "range"), P("from", "1"), P("to", "2"), P("variable", "i")], [Cmd("comment", P("text", "x"))])], context, CancellationToken.None);
        Assert.Empty(sink.Entries);
        var (plain, _, _) = await RunAsync([Block("loop", [P("type", "range"), P("from", "1"), P("to", "2"), P("variable", "i"), P("measure", "true")], [Cmd("comment", P("text", "x"))])]);
        Assert.Null(plain.Error);
    }

    [Fact]
    public async Task Inputs_defaults_required_inputs_and_outputs()
    {
        var commands = new[]
        {
            Cmd("input", P("name", "orderId"), P("type", "string")),
            Cmd("input", P("name", "retries"), P("type", "number"), P("default", "3"), P("required", "false")),
            Cmd("output", P("name", "total"), P("type", "number")),
            Cmd("set", P("name", "total"), P("value", "$retries$")),
            Cmd("variable", P("action", "multiply"), P("name", "total"), P("value", "2")),
        };

        var (ok, _, _) = await RunAsync(commands, new Dictionary<string, object?> { ["OrderId"] = "A1" });
        Assert.Equal(ExecutionStatus.Completed, ok.Status);
        Assert.Equal(6m, ok.Outputs["total"]);

        var (missing, _, _) = await RunAsync(commands);
        Assert.Equal(ExecutionStatus.Failed, missing.Status);
        Assert.Contains("Required input 'orderId'", missing.Error!.Message);
    }

    [Fact]
    public async Task Unsupported_commands_fail_clearly()
    {
        var (result, _, _) = await RunAsync([Cmd("excel", P("action", "open"))]);
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains("not supported by this agent version", result.Error!.Message);
    }

    [Fact]
    public async Task Cancellation_stops_the_run()
    {
        using var cancellation = new CancellationTokenSource(TimeSpan.FromMilliseconds(100));
        var (result, _, _) = await RunAsync([Cmd("delay", P("seconds", "30"))], cancellationToken: cancellation.Token);
        Assert.Equal(ExecutionStatus.Cancelled, result.Status);
    }

    [Fact]
    public async Task Logtofile_appends_lines_with_optional_timestamp()
    {
        var file = Path.Combine(Directory.CreateTempSubdirectory().FullName, "logs", "run.log");
        await RunAsync(
        [
            Cmd("logtofile", P("file", file), P("text", "first")),
            Cmd("logtofile", P("file", file), P("text", "second"), P("timestamp", "true"), P("timestampformat", "yyyy")),
        ]);

        var lines = File.ReadAllLines(file);
        Assert.Equal("first", lines[0]);
        Assert.Equal($"{DateTime.Now:yyyy} second", lines[1]);
        Assert.NotEqual(0xEF, File.ReadAllBytes(file)[0]); // no UTF-8 BOM

        await RunAsync([Cmd("logtofile", P("file", file), P("text", "only"), P("append", "false"))]);
        Assert.Equal(["only"], File.ReadAllLines(file));
    }

    private sealed class FakePictures : Botream.Agent.Core.Interfaces.IScreenPictureTaker
    {
        public int Taken { get; private set; }

        public ScreenPicture? TakeScreen()
        {
            Taken++;
            return new ScreenPicture([1, 2, 3], 16, 9);
        }
    }

    private sealed class BrokenPictures : Botream.Agent.Core.Interfaces.IScreenPictureTaker
    {
        public ScreenPicture? TakeScreen() => throw new InvalidOperationException("no screen in this session");
    }

    [Fact]
    public async Task A_failed_run_keeps_the_variables_and_the_screen_of_that_moment()
    {
        var pictures = new FakePictures();
        var engine = new ExecutionEngine(
            [new SetExecutor(), new VariableExecutor(), new LogExecutor()],
            new Expressions.ConditionEvaluator(),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<ExecutionEngine>.Instance,
            pictures);

        var (result, _, _) = await RunAsync(
        [
            Cmd("set", P("name", "orderNo"), P("type", "string"), P("value", "A-17")),
            Cmd("set", P("name", "pwd"), P("type", "string"), P("value", "hunter2")),
            Cmd("variable", P("action", "tonumber"), P("name", "orderNo"), P("output", "n")),
        ], engine: engine);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        var snapshot = result.Error!.Snapshot!;
        Assert.Equal("A-17", snapshot.Variables["orderNo"]);
        Assert.Equal(1, pictures.Taken);
        Assert.Equal((16, 9), (snapshot.Screen!.Width, snapshot.Screen.Height));

        // A handled error takes no picture; a completed run has no snapshot.
        var (handled, _, _) = await RunAsync(
            [Block("try", [], [Cmd("variable", P("action", "tonumber"), P("name", "x"), P("output", "n"))], Clause("catch", [], Cmd("log", P("message", "ok"))))],
            engine: engine);
        Assert.Equal(ExecutionStatus.Completed, handled.Status);
        Assert.Null(handled.Error);
        Assert.Equal(1, pictures.Taken);
    }

    [Fact]
    public async Task A_screen_that_cannot_be_pictured_does_not_hide_the_variables()
    {
        var engine = new ExecutionEngine([new SetExecutor()], new Expressions.ConditionEvaluator(), Microsoft.Extensions.Logging.Abstractions.NullLogger<ExecutionEngine>.Instance, new BrokenPictures());
        var (result, _, _) = await RunAsync([Cmd("set", P("name", "a"), P("type", "number"), P("value", "x"))], engine: engine);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Null(result.Error!.Snapshot!.Screen);
        Assert.NotNull(result.Error.Snapshot.Variables);
    }

    [Fact]
    public async Task A_task_failing_inside_runtask_reports_its_own_variables()
    {
        var pictures = new FakePictures();
        ExecutionEngine? engine = null;
        var child = new ResolvedTask("Child", [
            Cmd("set", P("name", "inner"), P("type", "string"), P("value", "seen")),
            Cmd("variable", P("action", "tonumber"), P("name", "inner"), P("output", "n")),
        ]);
        engine = new ExecutionEngine(
            [new SetExecutor(), new VariableExecutor(), new RunTaskExecutor(() => engine!, new Botream.Agent.Core.Interfaces.InMemoryTaskResolver([child]))],
            new Expressions.ConditionEvaluator(),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<ExecutionEngine>.Instance,
            pictures);

        var (result, _, _) = await RunAsync(
        [
            Cmd("set", P("name", "outer"), P("type", "string"), P("value", "caller")),
            Cmd("runtask", P("name", "Child")),
        ], engine: engine);

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        var snapshot = result.Error!.Snapshot!;
        Assert.Equal("seen", snapshot.Variables["inner"]);
        Assert.False(snapshot.Variables.ContainsKey("outer"));
        Assert.Equal(1, pictures.Taken); // once, where it failed
    }
}
