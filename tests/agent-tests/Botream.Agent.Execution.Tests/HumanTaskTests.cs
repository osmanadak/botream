using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public class HumanTaskTests
{
    /// <summary>The Inbox: a task is completed (or cancelled) after the run asked for it a few times.</summary>
    private sealed class FakeInbox : IHumanTaskClient
    {
        public List<HumanTaskRequest> Created { get; } = [];
        public List<int> Cancelled { get; } = [];
        /// <summary>What happens on the third look: Completed, Cancelled, Expired or Open (nobody comes).</summary>
        public string Ending { get; set; } = "Completed";
        private int _reads;

        private static readonly IReadOnlyList<HumanTaskFieldInfo> Fields = [new("Total", "number"), new("Date", "date"), new("Approved", "boolean")];

        public Task<HumanTaskState> CreateAsync(HumanTaskRequest request, CancellationToken cancellationToken)
        {
            if (request.Fields.Contains("money")) throw new InvalidOperationException("Unknown field type \"money\" of Total");
            Created.Add(request);
            return Task.FromResult(State(Created.Count, "Open"));
        }

        public Task<HumanTaskState> GetAsync(int id, CancellationToken cancellationToken) =>
            Task.FromResult(++_reads >= 3 ? State(id, Ending) : State(id, "Open"));

        public Task<HumanTaskState> CancelAsync(int id, CancellationToken cancellationToken)
        {
            Cancelled.Add(id);
            return Task.FromResult(State(id, "Cancelled"));
        }

        private static HumanTaskState State(int id, string status) =>
            status == "Completed"
                ? new(id, "Check invoice", status, "Approve", "ayse", new DateTimeOffset(2026, 10, 7, 9, 30, 0, TimeSpan.Zero), Fields,
                    new Dictionary<string, object?> { ["Total"] = 121m, ["Date"] = "2026-10-06", ["Approved"] = true })
                : new(id, "Check invoice", status, null, null, null, Fields, null);
    }

    private static Engine.ExecutionEngine Engine(IHumanTaskClient? client) =>
        CreateEngine(new HumanTaskExecutor(client) { PollInterval = TimeSpan.FromMilliseconds(10) });

    [Fact]
    public async Task Ask_puts_the_form_in_the_inbox_waits_and_returns_what_the_person_entered()
    {
        var inbox = new FakeInbox();
        var file = Path.Combine(Path.GetTempPath(), $"botream-invoice-{Guid.NewGuid():N}.pdf");
        await File.WriteAllBytesAsync(file, [0x25, 0x50, 0x44, 0x46]);
        try
        {
            var (result, context, log) = await RunAsync(
            [
                Cmd("set", P("name", "invoice"), P("type", "record"), P("value", """{"Total": 120}""")),
                Cmd("humantask", P("action", "ask"), P("title", "Check invoice"), P("fields", "Total:number, Date:date, Approved:boolean"), P("values", "$invoice$"),
                    P("required", "Total"), P("outcomes", "Approve, Reject"), P("assignee", "User, ali"), P("file", file), P("timeout", "60"), P("output", "review")),
            ], engine: Engine(inbox));

            Assert.Equal(ExecutionStatus.Completed, result.Status);
            var request = Assert.Single(inbox.Created);
            Assert.Equal(("Check invoice", "Total:number, Date:date, Approved:boolean", "Total"), (request.Title, request.Fields, request.Required));
            Assert.Equal(["Approve", "Reject"], request.Outcomes);
            Assert.Equal(["User", "ali"], request.Assignees);
            Assert.True(request.CancelWithRun);
            Assert.Equal(60, request.TimeoutMinutes);
            Assert.Equal(("application/pdf", 4), (request.File!.ContentType, request.File.Data.Length));
            Assert.Equal(120m, ((Dictionary<string, object?>)request.Values!)["Total"]);

            var review = (Dictionary<string, object?>)context.GetVariable("review")!;
            Assert.Equal(121m, review["Total"]);
            Assert.Equal(new DateTime(2026, 10, 6), review["Date"]);
            Assert.Equal(true, review["Approved"]);
            Assert.Equal(("Approve", "ayse", 1m, "Completed"), (review["Outcome"], review["CompletedBy"], review["TaskId"], review["TaskStatus"]));
            Assert.Contains("Waiting for a person: 'Check invoice' is in the Inbox (task 1)", log.Messages(ExecutionLogLevel.Info));
        }
        finally
        {
            File.Delete(file);
        }
    }

    [Fact]
    public async Task Create_goes_on_and_wait_get_and_cancel_use_its_id()
    {
        var inbox = new FakeInbox();
        var (result, context, _) = await RunAsync(
        [
            Cmd("humantask", P("action", "create"), P("title", "Check invoice"), P("fields", "Total:number"), P("timeout", "1440"), P("output", "taskId")),
            Cmd("humantask", P("action", "get"), P("id", "$taskId$"), P("output", "before")),
            Cmd("humantask", P("action", "wait"), P("id", "$taskId$"), P("output", "after")),
            Cmd("humantask", P("action", "cancel"), P("id", "$taskId$")),
        ], engine: Engine(inbox));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.False(Assert.Single(inbox.Created).CancelWithRun);
        Assert.Equal(1m, context.GetVariable("taskId"));
        Assert.Equal("Open", ((Dictionary<string, object?>)context.GetVariable("before")!)["TaskStatus"]);
        Assert.Equal("Approve", ((Dictionary<string, object?>)context.GetVariable("after")!)["Outcome"]);
        Assert.Equal([1], inbox.Cancelled);
    }

    [Theory]
    [InlineData("Cancelled", "The human task 'Check invoice' was cancelled")]
    [InlineData("Expired", "The human task 'Check invoice' expired before anyone completed it")]
    [InlineData("Open", "No one completed the human task within 0.002 minutes; it expired")]
    public async Task A_task_nobody_completes_is_an_error_the_task_can_catch(string ending, string error)
    {
        var inbox = new FakeInbox { Ending = ending };
        var (result, _, _) = await RunAsync([Cmd("humantask", P("action", "ask"), P("title", "Check invoice"), P("fields", "Total:number"), P("timeout", "0.002"), P("output", "review"))], engine: Engine(inbox));
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal(error, result.Error!.Message);
    }

    [Fact]
    public async Task Server_refusals_and_missing_servers_are_task_errors()
    {
        var (bad, _, _) = await RunAsync([Cmd("humantask", P("action", "ask"), P("title", "x"), P("fields", "Total:money"), P("output", "r"))], engine: Engine(new FakeInbox()));
        Assert.Equal("Unknown field type \"money\" of Total", bad.Error!.Message);
        var (missingFile, _, _) = await RunAsync([Cmd("humantask", P("action", "create"), P("title", "x"), P("fields", "Note"), P("file", @"C:\nowhere\invoice.pdf"), P("output", "r"))], engine: Engine(new FakeInbox()));
        Assert.Contains("File not found", missingFile.Error!.Message);
        var (offline, _, _) = await RunAsync([Cmd("humantask", P("action", "get"), P("id", "1"), P("output", "r"))], engine: Engine(null));
        Assert.Contains("needs a connection to the Botream server", offline.Error!.Message);
    }
}
