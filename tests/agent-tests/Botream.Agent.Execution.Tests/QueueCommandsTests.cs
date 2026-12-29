using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>The queue command and loop --type:queue against an in-memory queue (the server's rules: retries, references).</summary>
public class QueueCommandsTests
{
    private sealed class MemoryQueues(int maxRetries) : IWorkQueueClient
    {
        private sealed class Entry
        {
            public required string Id { get; init; }
            public string? Reference { get; init; }
            public object? Data { get; init; }
            public int Priority { get; init; }
            public DateTimeOffset? Due { get; init; }
            public int Attempt { get; set; }
            public string Status { get; set; } = "New";
            public string? Error { get; set; }
            public object? Result { get; set; }
        }

        private readonly Dictionary<string, List<Entry>> _queues = new(StringComparer.OrdinalIgnoreCase);
        private int _nextId;

        public List<string> Calls { get; } = [];

        public IEnumerable<(string Id, string Status, string? Error, object? Result, int Attempt)> Items(string queue) =>
            _queues[queue].Select(entry => (entry.Id, entry.Status, entry.Error, entry.Result, entry.Attempt));

        public Task<(string Id, bool Added)> AddAsync(string queue, object? data, string? reference, int priority, DateTimeOffset? due, CancellationToken cancellationToken)
        {
            var items = _queues.TryGetValue(queue, out var list) ? list : throw new InvalidOperationException($"Queue '{queue}' not found. Create it under Queues first");
            var existing = reference is null ? null : items.FirstOrDefault(entry => entry.Reference == reference && entry.Status != "Failed");
            if (existing is not null) return Task.FromResult((existing.Id, false));
            var entry = new Entry { Id = (++_nextId).ToString(), Reference = reference, Data = data, Priority = priority, Due = due };
            items.Add(entry);
            return Task.FromResult((entry.Id, true));
        }

        public Task<WorkItem?> NextAsync(string queue, CancellationToken cancellationToken)
        {
            Calls.Add($"next {queue}");
            if (!_queues.TryGetValue(queue, out var items)) throw new InvalidOperationException($"Queue '{queue}' not found. Create it under Queues first");
            // The server's order: priority, then the earliest deadline (none last), then arrival.
            var entry = items.Where(entry => entry.Status == "New")
                .OrderByDescending(entry => entry.Priority)
                .ThenBy(entry => entry.Due ?? DateTimeOffset.MaxValue)
                .ThenBy(entry => int.Parse(entry.Id))
                .FirstOrDefault();
            if (entry is null) return Task.FromResult<WorkItem?>(null);
            entry.Status = "InProgress";
            entry.Attempt++;
            return Task.FromResult<WorkItem?>(new WorkItem(entry.Id, entry.Reference, entry.Data, entry.Attempt, entry.Priority, entry.Status, entry.Due?.LocalDateTime));
        }

        public Task CompleteAsync(string itemId, object? result, CancellationToken cancellationToken)
        {
            Calls.Add($"complete {itemId}");
            var entry = InProgress(itemId);
            entry.Status = "Completed";
            entry.Result = result;
            return Task.CompletedTask;
        }

        public Task<bool> FailAsync(string itemId, string reason, bool allowRetry, CancellationToken cancellationToken)
        {
            Calls.Add($"fail {itemId}{(allowRetry ? string.Empty : " final")}");
            var entry = InProgress(itemId);
            var retry = allowRetry && entry.Attempt <= maxRetries;
            entry.Status = retry ? "New" : "Failed";
            entry.Error = reason;
            return Task.FromResult(retry);
        }

        public Task<int> CountAsync(string queue, string? status, CancellationToken cancellationToken) =>
            Task.FromResult(_queues[queue].Count(entry => status is null || entry.Status == status));

        public void Create(string name) => _queues[name] = [];

        private Entry InProgress(string itemId) =>
            _queues.Values.SelectMany(items => items).FirstOrDefault(entry => entry.Id == itemId && entry.Status == "InProgress")
                ?? throw new InvalidOperationException($"Item {itemId} is not being processed by this run");
    }

    private static ExecutionEngine Engine(MemoryQueues queues) => new(
        [new SetExecutor(), new InputExecutor(), new VariableExecutor(), new LogExecutor(), new QueueExecutor(queues)],
        new ConditionEvaluator(),
        NullLogger<ExecutionEngine>.Instance,
        queues: queues);

    [Fact]
    public async Task Items_are_added_taken_and_closed_by_hand()
    {
        var queues = new MemoryQueues(maxRetries: 0);
        queues.Create("Invoices");
        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "inv"), P("type", "record"), P("value", """{"No": "A-1", "Total": 10}""")),
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "$inv$"), P("reference", "A-1"), P("output", "first")),
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "$inv$"), P("reference", "A-1"), P("output", "again")),
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "plain text"), P("priority", "5"), P("output", "urgent")),
            Cmd("queue", P("action", "count"), P("queue", "Invoices"), P("status", "new"), P("output", "pending")),
            Cmd("queue", P("action", "next"), P("queue", "Invoices"), P("output", "item")),
            Cmd("queue", P("action", "complete"), P("item", "$item$"), P("result", "done")),
            Cmd("queue", P("action", "next"), P("queue", "Invoices"), P("output", "second")),
            Cmd("queue", P("action", "fail"), P("item", "$second$"), P("reason", "bad total")),
            Cmd("queue", P("action", "next"), P("queue", "Invoices"), P("output", "none")),
            Cmd("queue", P("action", "count"), P("queue", "Invoices"), P("output", "all")),
        ], engine: Engine(queues));

        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Equal("1", context.GetVariable("first"));
        Assert.Equal("1", context.GetVariable("again")); // same reference: not added twice
        Assert.Equal("2", context.GetVariable("urgent"));
        Assert.Equal(2m, context.GetVariable("pending"));
        var item = (Dictionary<string, object?>)context.GetVariable("item")!;
        Assert.Equal("2", item["Id"]); // the higher priority first
        Assert.Equal("plain text", item["Data"]);
        Assert.Equal("Completed", item["Status"]);
        var second = (Dictionary<string, object?>)context.GetVariable("second")!;
        Assert.Equal("A-1", second["Reference"]);
        Assert.Contains("fail 1 final", queues.Calls); // failed by hand: a business decision, no retry
        Assert.Equal(10m, ((Dictionary<string, object?>)second["Data"]!)["Total"]);
        Assert.Equal("Failed", second["Status"]);
        var none = (Dictionary<string, object?>)context.GetVariable("none")!;
        Assert.Equal(false, none["Found"]);
        Assert.Null(none["Id"]);
        Assert.Equal(2m, context.GetVariable("all"));
        Assert.Contains("Queue 'Invoices' already has item 1 with reference 'A-1'", log.Messages());
        Assert.Equal([("1", "Failed", "bad total", null, 1), ("2", "Completed", null, "done", 1)], queues.Items("Invoices").Select(entry => (entry.Id, entry.Status, entry.Error, entry.Result, entry.Attempt)));

        var (missing, _, _) = await RunAsync([Cmd("queue", P("action", "next"), P("queue", "Nope"), P("output", "x"))], engine: Engine(queues));
        Assert.Equal("Queue 'Nope' not found. Create it under Queues first", missing.Error!.Message);
        var (empty, _, _) = await RunAsync(
            [Cmd("input", P("name", "none"), P("type", "record")), Cmd("queue", P("action", "complete"), P("item", "$none$"))],
            new Dictionary<string, object?> { ["none"] = none },
            Engine(queues));
        Assert.Contains("the queue was empty", empty.Error!.Message);
    }

    [Fact]
    public async Task The_queue_loop_completes_good_items_fails_bad_ones_and_goes_on()
    {
        var queues = new MemoryQueues(maxRetries: 1);
        queues.Create("Orders");
        foreach (var (reference, amount) in new[] { ("O-1", "10"), ("O-2", "x"), ("O-3", "30"), ("O-5", "-5"), ("O-4", "40") })
        {
            await queues.AddAsync("Orders", new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase) { ["Amount"] = amount }, reference, 0, null, CancellationToken.None);
        }

        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "sum"), P("type", "number"), P("value", "0")),
            Block("loop", [P("type", "queue"), P("queue", "Orders"), P("variable", "order")],
            [
                Cmd("set", P("name", "amountText"), P("type", "string"), P("value", "$order.Data.Amount$")),
                Cmd("variable", P("action", "tonumber"), P("name", "amountText"), P("output", "amount")),
                Cmd("variable", P("action", "add"), P("name", "sum"), P("value", "$amount$")),
                Block("if", [P("condition", "$order.Reference$ = \"O-3\"")],
                [
                    // Closed by the round itself: the loop must not complete it again.
                    Cmd("queue", P("action", "fail"), P("item", "$order$"), P("reason", "needs approval")),
                ]),
                // A rule of the process: a business error is final, the item is not tried again.
                Block("if", [P("condition", "$amount$ < 0")], [Cmd("throw", P("message", "Negative amount"))]),
                Block("if", [P("condition", "$order.Reference$ = \"O-4\"")], [Cmd("break")]),
            ]),
            Cmd("queue", P("action", "count"), P("queue", "Orders"), P("status", "completed"), P("output", "done")),
        ], engine: Engine(queues));

        Assert.True(result.Error is null, result.Error?.Message);
        // O-2 fails twice (a system error: one retry), O-3 is failed by hand (final), O-5 breaks a rule (final), O-4 breaks the loop after being completed.
        var items = queues.Items("Orders").ToDictionary(entry => entry.Id);
        Assert.Equal("Completed", items["1"].Status);
        Assert.Equal(("Failed", 2), (items["2"].Status, items["2"].Attempt));
        Assert.StartsWith("Line ", items["2"].Error);
        Assert.Equal(("Failed", 1), (items["3"].Status, items["3"].Attempt));
        Assert.Equal("needs approval", items["3"].Error);
        Assert.Equal(("Failed", 1), (items["4"].Status, items["4"].Attempt));
        Assert.EndsWith("Negative amount", items["4"].Error);
        Assert.Equal("Completed", items["5"].Status);
        Assert.Equal(2m, context.GetVariable("done"));
        Assert.Equal(10m + 30m - 5m + 40m, context.GetVariable("sum"));
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Item 2 failed at line") && message.Contains("(system error)") && message.Contains("(back in the queue for another try)"));
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Item 4 failed at line") && message.Contains("(business error)") && !message.Contains("another try"));
        Assert.Equal("Queue 'Orders': 6 round(s), 2 completed, 4 failed", log.Messages().Last(message => message.StartsWith("Queue 'Orders'")));
        Assert.DoesNotContain("complete 3", queues.Calls);
        Assert.Contains("fail 3 final", queues.Calls);
        Assert.Contains("fail 4 final", queues.Calls);
    }

    [Fact]
    public async Task Items_carry_a_deadline_and_the_earliest_goes_first()
    {
        var queues = new MemoryQueues(maxRetries: 0);
        queues.Create("Invoices");
        var (result, context, _) = await RunAsync(
        [
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "no deadline")),
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "late"), P("due", "2026-11-20 17:30")),
            // A date alone means the end of that day.
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "soon"), P("due", "2026-11-10")),
            Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "empty"), P("due", "")),
            Cmd("queue", P("action", "next"), P("queue", "Invoices"), P("output", "first")),
            Cmd("queue", P("action", "next"), P("queue", "Invoices"), P("output", "second")),
            Cmd("queue", P("action", "next"), P("queue", "Invoices"), P("output", "third")),
        ], engine: Engine(queues));

        Assert.True(result.Error is null, result.Error?.Message);
        var first = (Dictionary<string, object?>)context.GetVariable("first")!;
        Assert.Equal("soon", first["Data"]);
        Assert.Equal(new DateTime(2026, 11, 10, 23, 59, 59), first["Due"]);
        Assert.Equal("late", ((Dictionary<string, object?>)context.GetVariable("second")!)["Data"]);
        var third = (Dictionary<string, object?>)context.GetVariable("third")!;
        Assert.Equal("no deadline", third["Data"]);
        Assert.Null(third["Due"]);

        var (bad, _, _) = await RunAsync([Cmd("queue", P("action", "add"), P("queue", "Invoices"), P("data", "x"), P("due", "next week"))], engine: Engine(queues));
        Assert.Contains("Expected a date/time for --due", bad.Error!.Message);
    }

    [Fact]
    public async Task Without_a_server_the_queue_command_is_not_supported()
    {
        var engine = new ExecutionEngine([new QueueExecutor(null)], new ConditionEvaluator(), NullLogger<ExecutionEngine>.Instance);
        var (result, _, _) = await RunAsync([Cmd("queue", P("action", "count"), P("queue", "Q"), P("output", "n"))], engine: engine);
        Assert.Contains("need a connection to the Botream server", result.Error!.Message);
        var (loop, _, _) = await RunAsync([Block("loop", [P("type", "queue"), P("queue", "Q"), P("variable", "i")], [])], engine: engine);
        Assert.Contains("need a connection to the Botream server", loop.Error!.Message);
    }
}
