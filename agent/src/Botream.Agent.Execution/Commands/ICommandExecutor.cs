using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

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

    /// <summary>
    /// The value of a set param: a formula the server listed (<see cref="CommandNode.Formulas"/>) is
    /// calculated, a lone <c>$reference$</c> keeps its type, other text has its references filled in.
    /// </summary>
    public static object? Evaluated(this CommandNode command, TaskExecutionContext context, string name, string raw) =>
        command.IsFormula(name) ? context.EvaluateFormula(raw) : context.Evaluate(raw);

    /// <summary>Evaluated value (a lone <c>$reference$</c> or a formula keeps its type), or <paramref name="fallback"/>.</summary>
    public static object? Value(this CommandNode command, TaskExecutionContext context, string name, object? fallback = null) =>
        command.Param(name) is { } raw ? command.Evaluated(context, name, raw) : fallback;

    public static string Text(this CommandNode command, TaskExecutionContext context, string name, string? fallback = null) =>
        command.Param(name) is { } raw
            ? ValueConverter.ToText(command.Evaluated(context, name, raw))
            : fallback ?? throw new DslRuntimeException($"Missing required parameter --{name}");

    public static decimal Number(this CommandNode command, TaskExecutionContext context, string name, decimal? fallback = null) =>
        command.Param(name) is { } raw
            ? ValueConverter.ToNumber(command.Evaluated(context, name, raw), $"--{name}")
            : fallback ?? throw new DslRuntimeException($"Missing required parameter --{name}");

    public static bool Bool(this CommandNode command, TaskExecutionContext context, string name, bool fallback) =>
        command.Param(name) is { } raw ? ValueConverter.ToBoolean(command.Evaluated(context, name, raw), $"--{name}") : fallback;
}
