using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Execution.Variables;

namespace Task1.Agent.Execution.Commands;

/// <summary>Executes one simple (non-block) command type. Block commands are handled by the engine.</summary>
public interface ICommandExecutor
{
    /// <summary>DSL command name, e.g. <c>log</c>.</summary>
    string CommandType { get; }

    Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken);
}

/// <summary>Typed access to command params, with interpolation and clear errors.</summary>
public static class CommandParamExtensions
{
    public static string Required(this CommandNode command, string name) =>
        command.Param(name) ?? throw new DslRuntimeException($"Missing required parameter --{name}");

    /// <summary>Evaluated value (a lone <c>$reference$</c> keeps its type), or <paramref name="fallback"/>.</summary>
    public static object? Value(this CommandNode command, TaskExecutionContext context, string name, object? fallback = null) =>
        command.Param(name) is { } raw ? context.Evaluate(raw) : fallback;

    public static string Text(this CommandNode command, TaskExecutionContext context, string name, string? fallback = null) =>
        command.Param(name) is { } raw
            ? ValueConverter.ToText(context.Evaluate(raw))
            : fallback ?? throw new DslRuntimeException($"Missing required parameter --{name}");

    public static decimal Number(this CommandNode command, TaskExecutionContext context, string name, decimal? fallback = null) =>
        command.Param(name) is { } raw
            ? ValueConverter.ToNumber(context.Evaluate(raw), $"--{name}")
            : fallback ?? throw new DslRuntimeException($"Missing required parameter --{name}");

    public static bool Bool(this CommandNode command, TaskExecutionContext context, string name, bool fallback) =>
        command.Param(name) is { } raw ? ValueConverter.ToBoolean(context.Evaluate(raw), $"--{name}") : fallback;
}
