using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Engine;

/// <summary>
/// Task-level error handling: the task error handler (<c>onerror … endonerror</c>) and the
/// per-command "on error" option (<c>--onerror:continue --errorto:err</c>).
/// </summary>
public sealed partial class ExecutionEngine
{
    /// <summary>How a run that hit an unhandled error ends after its error handler ran.</summary>
    private enum ErrorHandlerOutcome
    {
        /// <summary>The run fails with the original error (the default, <c>--then:fail</c>, or the handler failed).</summary>
        Failed,

        /// <summary><c>--then:complete</c>: the error counts as handled.</summary>
        Completed,

        /// <summary>The run was stopped while the handler ran.</summary>
        Cancelled,
    }

    /// <summary>Commands the on-error option does not apply to: blocks (try or onerror handle their errors) and pure flow commands.</summary>
    private static readonly HashSet<string> WithoutErrorOption = new(StringComparer.OrdinalIgnoreCase)
    {
        "step", "if", "loop", "try", "switch", "retry", "onerror", "break", "continue", "throw",
    };

    /// <summary>The record an error is given to a task as (<c>catch --error</c>, <c>onerror --error</c>, <c>--errorto</c>).</summary>
    /// <param name="exception">The error.</param>
    /// <param name="message">Its message, with secrets already masked.</param>
    internal static Dictionary<string, object?> ErrorRecord(DslRuntimeException exception, string message)
    {
        var error = ValueConverter.NewRecord();
        error["Message"] = message;
        error["Type"] = exception.Type.ToString();
        error["CommandLine"] = exception.Line is { } line ? (decimal)line : null;
        error["CommandType"] = exception.CommandType;
        error["Timestamp"] = DateTime.Now;
        return error;
    }

    /// <summary>The task error handler: the first enabled <c>onerror</c> block of the main level.</summary>
    private static CommandNode? FindErrorHandler(IReadOnlyList<CommandNode> commands) =>
        commands.FirstOrDefault(command => !command.Disabled && string.Equals(command.Type, "onerror", StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// Runs the task error handler for an error no catch handled, with the error record in its
    /// <c>--error</c> variable (<c>error</c> by default). It runs once: an error inside it is logged and
    /// the run fails with the original error. <c>stoptask</c> inside it ends the handler. A run that
    /// is already being cancelled does not run it.
    /// </summary>
    private async Task<ErrorHandlerOutcome> RunErrorHandlerAsync(CommandNode handler, DslRuntimeException exception, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (cancellationToken.IsCancellationRequested) return ErrorHandlerOutcome.Failed;
        var thenComplete = ThenComplete(handler, context);
        var record = ErrorRecord(exception, context.Secrets.Redact(exception.Message));
        var variable = handler.Param("error")?.Trim();
        context.SetVariable(string.IsNullOrEmpty(variable) ? "error" : variable, record);

        context.CurrentCommand = handler;
        context.Log(ExecutionLogLevel.Info, $"Running the task error handler (line {handler.Line?.ToString() ?? "?"}) for the error at line {exception.Line?.ToString() ?? "?"}");
        // A bare throw inside passes this error on: the run fails with it.
        var outer = context.CaughtError;
        context.CaughtError = record;
        try
        {
            await InBlockAsync(context, () => ExecuteBlockAsync(handler.Body ?? [], context, cancellationToken));
        }
        catch (DslRuntimeException failure)
        {
            context.Log(ExecutionLogLevel.Error, $"The task error handler failed at line {failure.Line?.ToString() ?? "?"} ({failure.CommandType}): {context.Secrets.Redact(failure.Message)}. The run fails with the original error");
            return ErrorHandlerOutcome.Failed;
        }
        catch (StopTaskException)
        {
            context.Log(ExecutionLogLevel.Info, "The task error handler was ended by stoptask");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            context.Log(ExecutionLogLevel.Warning, "Execution cancelled in the task error handler");
            return ErrorHandlerOutcome.Cancelled;
        }
        finally
        {
            context.CaughtError = outer;
            context.CurrentCommand = handler;
        }

        if (!thenComplete) return ErrorHandlerOutcome.Failed;
        context.Log(ExecutionLogLevel.Warning, $"The error at line {exception.Line?.ToString() ?? "?"} was handled by the task error handler: the run ends as completed (--then:complete)");
        return ErrorHandlerOutcome.Completed;
    }

    /// <summary><c>onerror --then</c>: <c>fail</c> (default) or <c>complete</c>; an unknown value fails (with a warning).</summary>
    private static bool ThenComplete(CommandNode handler, TaskExecutionContext context)
    {
        var then = handler.Param("then")?.Trim();
        if (string.IsNullOrEmpty(then) || then.Equals("fail", StringComparison.OrdinalIgnoreCase)) return false;
        if (then.Equals("complete", StringComparison.OrdinalIgnoreCase)) return true;
        context.Log(ExecutionLogLevel.Warning, $"Unknown onerror --then '{then}' (use fail or complete): the run fails");
        return false;
    }

    /// <summary>
    /// Whether a command goes on after a failure (<c>--onerror:continue</c>). <c>stop</c> (or no value)
    /// keeps the usual behaviour; any other value is an error of the command.
    /// </summary>
    private static bool ContinuesOnError(CommandNode command)
    {
        var value = command.Param("onerror")?.Trim();
        if (string.IsNullOrEmpty(value) || WithoutErrorOption.Contains(command.Type) || value.Equals("stop", StringComparison.OrdinalIgnoreCase)) return false;
        if (value.Equals("continue", StringComparison.OrdinalIgnoreCase)) return true;
        throw new DslRuntimeException($"Unknown --onerror '{value}'. Use stop or continue") { Line = command.Line, CommandType = command.Type };
    }

    /// <summary>
    /// <c>--onerror:continue</c>: runs the command (with its retries); when it still fails, the error
    /// is logged as a warning, given to <c>--errorto</c>, and the task goes on with the next command.
    /// The error counts as handled, so the debugger does not stop at it. When the command goes
    /// through, <c>--errorto</c> is emptied (a loop round never sees the error of an earlier round).
    /// </summary>
    private async Task<FlowSignal> ContinueOnErrorAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var errorTo = command.Param("errorto")?.Trim();
        if (string.IsNullOrEmpty(errorTo)) errorTo = null;
        context.CatchDepth++;
        try
        {
            var signal = await ExecuteCommandCoreAsync(command, context, cancellationToken);
            if (errorTo is not null) context.SetVariable(errorTo, null);
            return signal;
        }
        catch (DslRuntimeException exception)
        {
            context.CurrentCommand = command;
            var message = context.Secrets.Redact(exception.Message);
            context.Log(ExecutionLogLevel.Warning, $"Line {exception.Line?.ToString() ?? command.Line?.ToString() ?? "?"} ({command.Type}) failed and the task goes on (--onerror:continue): {message}");
            if (errorTo is not null) context.SetVariable(errorTo, ErrorRecord(exception, message));
            return FlowSignal.Next;
        }
        finally
        {
            context.CatchDepth--;
        }
    }
}
