using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;

namespace Botream.Agent.Execution.Tests;

public sealed class CollectingSink : IExecutionLogSink
{
    public List<ExecutionLogEntry> Entries { get; } = [];

    public IEnumerable<string> Messages(ExecutionLogLevel? level = null) =>
        Entries.Where(entry => level is null || entry.Level == level).Select(entry => entry.Message);

    public void Write(ExecutionLogEntry entry) => Entries.Add(entry);
}

/// <summary>Fails the first <see cref="FailuresBeforeSuccess"/> calls, then succeeds.</summary>
public sealed class FlakyExecutor : ICommandExecutor
{
    public int FailuresBeforeSuccess { get; set; }

    public int Calls { get; private set; }

    public string CommandType => "flaky";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        Calls++;
        if (Calls <= FailuresBeforeSuccess) throw new InvalidOperationException($"flaky failure {Calls}");
        return Task.CompletedTask;
    }
}

/// <summary>Compact builders for command trees plus a ready-made engine.</summary>
public static class Dsl
{
    private static int _line;

    public static CommandNode Cmd(string type, params (string Name, string Value)[] parameters) => new()
    {
        Id = Guid.NewGuid().ToString("N"),
        Type = type,
        Line = ++_line,
        Params = parameters.ToDictionary(p => p.Name, p => p.Value),
    };

    public static CommandNode Block(string type, (string, string)[] parameters, CommandNode[] body, params CommandNode[] branches)
    {
        var node = Cmd(type, parameters);
        return new CommandNode
        {
            Id = node.Id,
            Type = type,
            Line = node.Line,
            Params = node.Params,
            Body = [.. body],
            Branches = [.. branches],
        };
    }

    public static CommandNode Clause(string type, (string, string)[] parameters, params CommandNode[] body)
    {
        var node = Cmd(type, parameters);
        return new CommandNode { Id = node.Id, Type = type, Line = node.Line, Params = node.Params, Body = [.. body] };
    }

    public static (string, string) P(string name, string value) => (name, value);

    public static ExecutionEngine CreateEngine(params ICommandExecutor[] extra) => new(
        [
            new CommentExecutor(), new LogExecutor(), new LogToFileExecutor(), new DelayExecutor(), new SetExecutor(),
            new InputExecutor(), new OutputExecutor(), new VariableExecutor(), .. extra,
        ],
        // A wait executor among them also answers the element and picture conditions.
        new ConditionEvaluator(screenProbe: extra.OfType<IScreenStateProbe>().FirstOrDefault()),
        NullLogger<ExecutionEngine>.Instance);

    public static async Task<(ExecutionResult Result, TaskExecutionContext Context, CollectingSink Log)> RunAsync(
        CommandNode[] commands,
        IReadOnlyDictionary<string, object?>? inputs = null,
        ExecutionEngine? engine = null,
        CancellationToken cancellationToken = default)
    {
        var sink = new CollectingSink();
        var context = new TaskExecutionContext(sink, inputs);
        var result = await (engine ?? CreateEngine()).RunAsync(commands, context, cancellationToken);
        return (result, context, sink);
    }
}
