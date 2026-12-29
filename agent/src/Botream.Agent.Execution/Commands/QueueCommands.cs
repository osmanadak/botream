using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>queue --action:add|next|complete|fail|count</c>: work items on the server's queues. The item
/// record (<c>Found</c>, <c>Id</c>, <c>Reference</c>, <c>Data</c>, <c>Attempt</c>, <c>Priority</c>,
/// <c>Status</c>, <c>Due</c>) is shared with <c>loop --type:queue</c>, which auto-completes items its round
/// did not close itself.
/// </summary>
public sealed class QueueExecutor(IWorkQueueClient? queues) : ICommandExecutor
{
    public string CommandType => "queue";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var client = queues ?? throw new CommandNotSupportedException("Work queues need a connection to the Botream server");
        switch (command.Required("action").ToLowerInvariant())
        {
            case "add":
            {
                var reference = command.Param("reference") is null ? null : command.Text(context, "reference").Trim();
                var (id, added) = await Checked(client.AddAsync(
                    command.Text(context, "queue"),
                    command.Value(context, "data"),
                    string.IsNullOrEmpty(reference) ? null : reference,
                    (int)command.Number(context, "priority", 0),
                    Due(command, context),
                    cancellationToken));
                context.Log(ExecutionLogLevel.Info, added ? $"Added item {id} to queue '{command.Text(context, "queue")}'" : $"Queue '{command.Text(context, "queue")}' already has item {id} with reference '{reference}'");
                Web.SetOutput(command, context, id);
                break;
            }
            case "next":
            {
                var item = await Checked(client.NextAsync(command.Text(context, "queue"), cancellationToken));
                Web.SetOutput(command, context, ToRecord(item), required: true);
                break;
            }
            case "complete":
            {
                var item = ItemRecord(command, context);
                await Checked(client.CompleteAsync(ItemId(item), command.Param("result") is null ? null : command.Value(context, "result"), cancellationToken));
                item["Status"] = "Completed";
                break;
            }
            case "fail":
            {
                var item = ItemRecord(command, context);
                var reason = command.Text(context, "reason");
                // A failure reported by hand is a business decision unless the task says otherwise.
                var allowRetry = command.Param("retry") is not null && command.Bool(context, "retry", false);
                var retried = await Checked(client.FailAsync(ItemId(item), reason, allowRetry, cancellationToken));
                item["Status"] = retried ? "New" : "Failed";
                context.Log(ExecutionLogLevel.Warning, $"Item {item["Id"]} failed: {reason}{(retried ? " (back in the queue for another try)" : string.Empty)}");
                break;
            }
            case "count":
            {
                var status = command.Param("status") is null ? null : command.Text(context, "status").Trim();
                var count = await Checked(client.CountAsync(command.Text(context, "queue"), StatusName(status), cancellationToken));
                Web.SetOutput(command, context, (decimal)count, required: true);
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown queue action '{command.Param("action")}'");
        }
    }

    /// <summary>The item as a DSL record; an empty queue gives a record with Found false.</summary>
    public static Dictionary<string, object?> ToRecord(WorkItem? item)
    {
        var record = ValueConverter.NewRecord();
        record["Found"] = item is not null;
        record["Id"] = item?.Id;
        record["Reference"] = item?.Reference;
        record["Data"] = item?.Data;
        record["Attempt"] = item is null ? null : (decimal)item.Attempt;
        record["Priority"] = item is null ? null : (decimal)item.Priority;
        record["Status"] = item?.Status;
        record["Due"] = item?.Due;
        return record;
    }

    /// <summary>
    /// <c>--due</c>: the item's deadline in this machine's time; midnight (a date without a time)
    /// means the end of that day. Empty: none (the queue's SLA applies).
    /// </summary>
    internal static DateTimeOffset? Due(CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("due") is null) return null;
        var value = command.Value(context, "due");
        if (value is null || (value is string text && string.IsNullOrWhiteSpace(text))) return null;
        var due = ValueConverter.ToDateTime(value, what: "--due");
        if (due.TimeOfDay == TimeSpan.Zero) due = due.AddDays(1).AddSeconds(-1);
        return new DateTimeOffset(DateTime.SpecifyKind(due, DateTimeKind.Unspecified), TimeZoneInfo.Local.GetUtcOffset(due));
    }

    private static Dictionary<string, object?> ItemRecord(CommandNode command, TaskExecutionContext context) =>
        command.Value(context, "item") as Dictionary<string, object?>
            ?? throw new DslRuntimeException("--item must be the record of queue --action:next or of loop --type:queue");

    private static string ItemId(Dictionary<string, object?> item) =>
        item.TryGetValue("Id", out var id) && ValueConverter.ToText(id) is { Length: > 0 } text
            ? text
            : throw new DslRuntimeException("The item has no Id: the queue was empty (check $item.Found$ first)");

    /// <summary>DSL status names (any casing) → the server's.</summary>
    private static string? StatusName(string? status) => status?.ToLowerInvariant() switch
    {
        null or "" => null,
        "new" => "New",
        "inprogress" => "InProgress",
        "completed" => "Completed",
        "failed" => "Failed",
        var other => throw new DslRuntimeException($"Unknown status '{other}'. Use new, inprogress, completed or failed"),
    };

    /// <summary>Server refusals (no such queue, item not taken by this run) as plain task errors.</summary>
    internal static async Task<T> Checked<T>(Task<T> operation)
    {
        try
        {
            return await operation;
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }

    internal static async Task Checked(Task operation)
    {
        try
        {
            await operation;
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }
}
