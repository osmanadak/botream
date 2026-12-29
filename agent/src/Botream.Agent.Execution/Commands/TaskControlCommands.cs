using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Commands;

/// <summary>Shared by stoptask, pausetask and resumetask: another task's runs, through the server.</summary>
internal static class TaskControl
{
    public static string? TargetTask(CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("name") is null) return null;
        var name = command.Text(context, "name").Trim();
        return name.Length > 0 ? name : null;
    }

    public static async Task ControlOtherAsync(
        ITaskControlClient? client, TaskControlAction action, string task, string? message, CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (client is null) throw new CommandNotSupportedException($"{command.Type} --name needs a connection to the Botream server");
        int count;
        try
        {
            count = await client.ControlAsync(action, task, message, cancellationToken);
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message, exception);
        }
        var (verb, done) = action switch
        {
            TaskControlAction.Stop => ("stop", "Stopped"),
            TaskControlAction.Pause => ("pause", "Paused"),
            _ => ("resume", "Resumed"),
        };
        context.Log(ExecutionLogLevel.Info, count == 0 ? $"No run of task '{task}' to {verb}" : $"{done} {count} run{(count == 1 ? string.Empty : "s")} of task '{task}'");
        Web.SetOutput(command, context, (decimal)count);
    }

    public static string? Message(CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("message") is null) return null;
        var message = command.Text(context, "message").Trim();
        return message.Length > 0 ? message : null;
    }
}

/// <summary>
/// <c>stoptask</c>: ends the run successfully (<c>--scope:task</c>: only the current task, so a
/// called task returns to its caller). <c>--name</c>: stops the runs of another task instead.
/// </summary>
public sealed class StopTaskExecutor(ITaskControlClient? client = null) : ICommandExecutor
{
    public string CommandType => "stoptask";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var message = TaskControl.Message(command, context);
        if (TaskControl.TargetTask(command, context) is { } other)
        {
            await TaskControl.ControlOtherAsync(client, TaskControlAction.Stop, other, message, command, context, cancellationToken);
            return;
        }
        var scope = command.Param("scope") is null ? "run" : command.Text(context, "scope").Trim().ToLowerInvariant();
        if (scope is not ("run" or "task")) throw new DslRuntimeException($"Unknown --scope '{scope}'. Use run or task");
        throw new StopTaskException(message, wholeRun: scope == "run");
    }
}

/// <summary>
/// <c>pausetask</c>: the run waits until it is resumed (the agent's progress window, the web app,
/// <c>resumetask</c>) or <c>--timeout</c> seconds pass. <c>--name</c>: pauses another task's runs.
/// </summary>
public sealed class PauseTaskExecutor(ITaskControlClient? client = null) : ICommandExecutor
{
    public string CommandType => "pausetask";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var message = TaskControl.Message(command, context);
        if (TaskControl.TargetTask(command, context) is { } other)
        {
            await TaskControl.ControlOtherAsync(client, TaskControlAction.Pause, other, message, command, context, cancellationToken);
            return;
        }
        var timeout = command.Param("timeout") is null ? 0 : command.Number(context, "timeout", 0);
        if (timeout < 0) throw new DslRuntimeException("--timeout cannot be negative");

        context.Log(ExecutionLogLevel.Warning, message is null ? "Paused by the task: waiting to be resumed" : $"Paused by the task: {context.Secrets.Redact(message)}");
        if (!context.Control.Pause(message)) return; // already paused from outside: the engine waits anyway
        if (timeout == 0)
        {
            await context.Control.WaitIfPausedAsync(cancellationToken);
        }
        else
        {
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timer.CancelAfter(TimeSpan.FromSeconds((double)timeout));
            try
            {
                await context.Control.WaitIfPausedAsync(timer.Token);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                if (context.Control.Resume()) context.Log(ExecutionLogLevel.Info, $"Resumed after {timeout:0.##} s (--timeout)");
                return;
            }
        }
        context.Log(ExecutionLogLevel.Info, "Resumed");
    }
}

/// <summary><c>resumetask --name</c>: resumes the paused runs of another task.</summary>
public sealed class ResumeTaskExecutor(ITaskControlClient? client = null) : ICommandExecutor
{
    public string CommandType => "resumetask";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken) =>
        TaskControl.ControlOtherAsync(
            client,
            TaskControlAction.Resume,
            TaskControl.TargetTask(command, context) ?? throw new DslRuntimeException("--name is required: the task to resume"),
            null,
            command,
            context,
            cancellationToken);
}
