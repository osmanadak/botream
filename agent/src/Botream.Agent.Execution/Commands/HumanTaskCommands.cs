using System.Globalization;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>humantask --action:ask|create|wait|get|cancel</c>: a form for a person in the web app's
/// Inbox. <c>ask</c> creates it and waits (the task goes away if the run ends first); <c>create</c>
/// goes on at once, and <c>wait</c>/<c>get</c> read it later by its id. The result record has the
/// fields, <c>Outcome</c> (the button pressed), <c>CompletedBy</c>, <c>CompletedAt</c>, <c>TaskId</c>
/// and <c>TaskStatus</c>.
/// </summary>
public sealed class HumanTaskExecutor(IHumanTaskClient? client = null) : ICommandExecutor
{
    /// <summary>How often a waiting run asks the server whether the person is done.</summary>
    public TimeSpan PollInterval { get; init; } = TimeSpan.FromSeconds(3);

    private static readonly Dictionary<string, string> ContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".pdf"] = "application/pdf",
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".gif"] = "image/gif",
        [".webp"] = "image/webp",
        [".bmp"] = "image/bmp",
        [".txt"] = "text/plain",
        [".csv"] = "text/plain",
        [".log"] = "text/plain",
        [".json"] = "text/plain",
        [".xml"] = "text/plain",
    };

    /// <summary>The largest file shown next to a form.</summary>
    public const int MaxFileBytes = 10 * 1024 * 1024;

    public string CommandType => "humantask";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var tasks = client ?? throw new CommandNotSupportedException("humantask needs a connection to the Botream server (the Inbox is in the web app)");
        switch (command.Required("action").ToLowerInvariant())
        {
            case "ask":
            {
                var timeout = Minutes(command, context);
                var task = await QueueExecutor.Checked(tasks.CreateAsync(Request(command, context, timeout, cancelWithRun: true), cancellationToken));
                context.Log(ExecutionLogLevel.Info, $"Waiting for a person: '{task.Title}' is in the Inbox (task {task.Id})");
                var done = await WaitAsync(tasks, task, timeout, context, cancellationToken);
                Web.SetOutput(command, context, Finished(done, timeout, expires: true), required: true);
                break;
            }
            case "create":
            {
                var task = await QueueExecutor.Checked(tasks.CreateAsync(Request(command, context, Minutes(command, context), cancelWithRun: false), cancellationToken));
                context.Log(ExecutionLogLevel.Info, $"'{task.Title}' is in the Inbox (task {task.Id})");
                Web.SetOutput(command, context, (decimal)task.Id, required: true);
                break;
            }
            case "wait":
            {
                var timeout = Minutes(command, context);
                var task = await QueueExecutor.Checked(tasks.GetAsync(Id(command, context), cancellationToken));
                if (task.Status == "Open") context.Log(ExecutionLogLevel.Info, $"Waiting for a person: '{task.Title}' (task {task.Id})");
                var done = await WaitAsync(tasks, task, timeout, context, cancellationToken);
                Web.SetOutput(command, context, Finished(done, timeout, expires: false), required: true);
                break;
            }
            case "get":
                Web.SetOutput(command, context, ToRecord(await QueueExecutor.Checked(tasks.GetAsync(Id(command, context), cancellationToken))), required: true);
                break;
            case "cancel":
            {
                var task = await QueueExecutor.Checked(tasks.CancelAsync(Id(command, context), cancellationToken));
                context.Log(ExecutionLogLevel.Info, task.Status == "Cancelled" ? $"'{task.Title}' was taken out of the Inbox" : $"'{task.Title}' is {task.Status.ToLowerInvariant()} already");
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown humantask action '{command.Param("action")}'. Use ask, create, wait, get or cancel");
        }
    }

    /// <summary>Polls until the task is no longer open, or the timeout (minutes, 0: none) passes.</summary>
    private async Task<HumanTaskState?> WaitAsync(IHumanTaskClient tasks, HumanTaskState task, double timeoutMinutes, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var deadline = timeoutMinutes > 0 ? DateTimeOffset.UtcNow.AddMinutes(timeoutMinutes) : DateTimeOffset.MaxValue;
        while (task.Status == "Open")
        {
            if (DateTimeOffset.UtcNow >= deadline) return null;
            await Task.Delay(PollInterval, cancellationToken);
            await context.Control.WaitIfPausedAsync(cancellationToken);
            task = await QueueExecutor.Checked(tasks.GetAsync(task.Id, cancellationToken));
        }
        return task;
    }

    /// <summary>The result of a finished wait; a task nobody completed is an error the task can catch.</summary>
    private static Dictionary<string, object?> Finished(HumanTaskState? task, double timeoutMinutes, bool expires)
    {
        if (task is null)
        {
            var minutes = timeoutMinutes.ToString("0.###", CultureInfo.InvariantCulture);
            throw new DslRuntimeException(expires
                ? $"No one completed the human task within {minutes} minutes; it expired"
                : $"No one completed the human task within {minutes} minutes (it stays in the Inbox)");
        }
        return task.Status switch
        {
            "Completed" => ToRecord(task),
            "Expired" => throw new DslRuntimeException($"The human task '{task.Title}' expired before anyone completed it"),
            _ => throw new DslRuntimeException($"The human task '{task.Title}' was cancelled"),
        };
    }

    /// <summary>The task as a DSL record: the entered values (dates as dates), Outcome, CompletedBy, CompletedAt, TaskId, TaskStatus.</summary>
    public static Dictionary<string, object?> ToRecord(HumanTaskState task)
    {
        var record = ValueConverter.NewRecord();
        foreach (var field in task.Fields)
        {
            object? value = null;
            task.Values?.TryGetValue(field.Name, out value);
            record[field.Name] = field.Type == "date" && value is string text && DateTime.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
                ? date
                : value;
        }
        record["Outcome"] = task.Outcome;
        record["CompletedBy"] = task.CompletedBy;
        record["CompletedAt"] = task.CompletedAt?.LocalDateTime;
        record["TaskId"] = (decimal)task.Id;
        record["TaskStatus"] = task.Status;
        return record;
    }

    private static HumanTaskRequest Request(CommandNode command, TaskExecutionContext context, double timeoutMinutes, bool cancelWithRun) =>
        new(
            command.Text(context, "title"),
            Optional(command, context, "description"),
            command.Text(context, "fields"),
            Optional(command, context, "required"),
            Optional(command, context, "readonly"),
            command.Param("values") is null ? null : command.Value(context, "values"),
            List(Optional(command, context, "outcomes") ?? "Done"),
            List(Optional(command, context, "assignee") ?? string.Empty),
            timeoutMinutes,
            File(command, context),
            cancelWithRun);

    private static HumanTaskFile? File(CommandNode command, TaskExecutionContext context)
    {
        if (Optional(command, context, "file") is null) return null;
        var path = FileSystem.FullPath(command, context, "file");
        var info = new FileInfo(path);
        if (!info.Exists) throw new DslRuntimeException($"File not found: {path}");
        if (info.Length > MaxFileBytes) throw new DslRuntimeException($"{info.Name} is larger than {MaxFileBytes / 1024 / 1024} MB: the Inbox shows files up to that size");
        var contentType = ContentTypes.GetValueOrDefault(info.Extension, "application/octet-stream");
        return new HumanTaskFile(info.Name, contentType, System.IO.File.ReadAllBytes(path));
    }

    private static double Minutes(CommandNode command, TaskExecutionContext context)
    {
        var minutes = (double)command.Number(context, "timeout", 0);
        return minutes < 0 ? throw new DslRuntimeException("--timeout cannot be negative") : minutes;
    }

    private static int Id(CommandNode command, TaskExecutionContext context)
    {
        var id = command.Number(context, "id");
        return id >= 1 && id == Math.Floor(id) && id <= int.MaxValue ? (int)id : throw new DslRuntimeException($"--id must be the number humantask --action:create gave, not {id}");
    }

    private static string? Optional(CommandNode command, TaskExecutionContext context, string name)
    {
        if (command.Param(name) is null) return null;
        var text = command.Text(context, name).Trim();
        return text.Length > 0 ? text : null;
    }

    private static IReadOnlyList<string> List(string text) =>
        text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct(StringComparer.Ordinal).ToList();
}
