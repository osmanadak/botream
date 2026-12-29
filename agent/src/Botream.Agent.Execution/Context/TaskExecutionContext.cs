using System.Collections;
using System.Text.RegularExpressions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Context;

/// <summary>
/// State of one task run: variables, inputs/outputs and the log sink. Variable names are
/// case-insensitive, matching the DSL validator.
/// </summary>
public sealed partial class TaskExecutionContext
{
    private readonly Dictionary<string, object?> _variables = new(StringComparer.OrdinalIgnoreCase);
    private readonly IExecutionLogSink _logSink;

    public TaskExecutionContext(IExecutionLogSink logSink, IReadOnlyDictionary<string, object?>? inputs = null)
    {
        _logSink = logSink;
        Inputs = inputs ?? new Dictionary<string, object?>();
    }

    /// <summary>0 for the main task, +1 for every nested <c>runtask</c>.</summary>
    public int CallDepth { get; private init; }

    /// <summary>
    /// Context for a task called by <c>runtask</c>: same log, own variables, sessions and resources.
    /// </summary>
    /// <param name="inputs">The called task's input values.</param>
    /// <param name="healingMode">The called task's self-healing policy; null keeps the caller's.</param>
    /// <param name="taskName">The called task's name (<c>$System.TaskName$</c>).</param>
    public TaskExecutionContext CreateChild(IReadOnlyDictionary<string, object?> inputs, HealingMode? healingMode = null, string? taskName = null) =>
        new(_logSink, inputs)
        {
            CallDepth = CallDepth + 1,
            Control = Control,
            Secrets = Secrets,
            Performance = Performance,
            Healing = healingMode is { } mode ? Healing with { Mode = mode } : Healing,
            HealingSink = HealingSink,
            ElementHealth = ElementHealth,
            TaskName = taskName ?? TaskName,
            ExecutionId = ExecutionId,
            AgentName = AgentName,
            ImplicitErrorVariable = ImplicitErrorVariable,
            Globals = Globals,
            Pictures = Pictures,
        };

    /// <summary>Where measured loop rounds go (null: not measured, e.g. tests and local runs without a server).</summary>
    public IPerformanceSink? Performance { get; init; }

    /// <summary>Self-healing of elements that are not found (see ElementHealing).</summary>
    public HealingOptions Healing { get; init; } = HealingOptions.Default;

    /// <summary>Where healed elements are reported (null: nowhere, e.g. tests).</summary>
    public IHealingSink? HealingSink { get; init; }

    /// <summary>The running task's name, for <c>$System.TaskName$</c> (a called task has its own).</summary>
    public string? TaskName { get; init; }

    /// <summary>The run's id on the server, for <c>$System.ExecutionId$</c> (null for local runs).</summary>
    public string? ExecutionId { get; init; }

    /// <summary>The agent's name, for <c>$System.AgentName$</c>.</summary>
    public string? AgentName { get; init; }

    /// <summary>
    /// Fill the built-in <c>$error$</c> in every catch, as tasks from servers before catch
    /// declared its error variable (<c>--error</c>) expect.
    /// </summary>
    public bool ImplicitErrorVariable { get; init; }

    /// <summary>The error the catch section being run handled (what a bare <c>throw</c> passes on); null outside catch.</summary>
    public IReadOnlyDictionary<string, object?>? CaughtError { get; internal set; }

    private SystemVariables? _system;

    /// <summary>Pictures marked in the editor that the run's <c>image</c> commands look for, by id (PNG/JPEG bytes).</summary>
    public IReadOnlyDictionary<string, byte[]> Pictures { get; init; } = new Dictionary<string, byte[]>();

    /// <summary>The global values of the run (<c>$Global.Name$</c>), shared with called tasks; empty without a server.</summary>
    public Dictionary<string, object?> Globals { get; init; } = ValueConverter.NewRecord();

    /// <summary>Where element commands report how they found their element (null: not measured, e.g. tests).</summary>
    public IElementHealthSink? ElementHealth { get; init; }

    /// <summary>Passwords seen by this run; masked in everything the run reports.</summary>
    public SecretRegistry Secrets { get; private init; } = new();

    /// <summary>Pause/resume of this run (shared with called tasks).</summary>
    public ExecutionControl Control { get; init; } = new();

    /// <summary>Set for a debug run (the IDE's Debug button); tasks called through runtask run without it.</summary>
    public ExecutionDebugger? Debugger { get; init; }

    /// <summary>How many blocks (if, loop, try, their clauses) enclose the running command; 0 at the top.</summary>
    public int BlockDepth { get; internal set; }

    /// <summary>How many try blocks with a catch section enclose the running command (errors there are handled).</summary>
    public int CatchDepth { get; internal set; }

    /// <summary>
    /// Called before each command of this task (not of tasks it calls), e.g. for a progress display.
    /// Must be quick; it runs on the execution thread.
    /// </summary>
    public Action<CommandNode>? CommandStarting { get; init; }

    /// <summary>Values passed in by the caller (schedule, runtask, manual run).</summary>
    public IReadOnlyDictionary<string, object?> Inputs { get; }

    /// <summary>Names declared with <c>output</c>; their values form the task result.</summary>
    public List<string> DeclaredOutputs { get; } = [];

    /// <summary>The command being executed (for log line numbers).</summary>
    public CommandNode? CurrentCommand { get; internal set; }

    public IReadOnlyDictionary<string, object?> Variables => _variables;

    /// <summary><c>$name$</c>, <c>$record.Property$</c>, <c>$list[0]$</c>; any other <c>$</c> is plain text.</summary>
    [GeneratedRegex(@"\$[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*\$")]
    private static partial Regex ReferencePattern();

    private readonly Dictionary<Type, object> _resources = [];

    /// <summary>
    /// A per-run resource (e.g. the browser automation session), created on first use and
    /// disposed when the run ends.
    /// </summary>
    public T GetOrAddResource<T>(Func<T> create)
        where T : class
    {
        if (_resources.TryGetValue(typeof(T), out var existing)) return (T)existing;
        var resource = create();
        _resources[typeof(T)] = resource;
        return resource;
    }

    private readonly Dictionary<string, object> _sessions = new(StringComparer.OrdinalIgnoreCase);

    private static string SessionKey(string kind, string name) => kind + ":" + name;

    /// <summary>
    /// Registers a named session (<c>excel --action:open --session:Invoices</c>). Several sessions of
    /// the same kind may be open at once; names are case-insensitive and unique per kind.
    /// </summary>
    public void OpenSession(string kind, string name, object session)
    {
        if (string.IsNullOrWhiteSpace(name)) throw new DslRuntimeException("--session must not be empty");
        if (!_sessions.TryAdd(SessionKey(kind, name), session))
        {
            throw new DslRuntimeException($"A {kind} session named '{name}' is already open. Close it first or choose another name");
        }
    }

    public T GetSession<T>(string kind, string name)
        where T : class =>
        _sessions.TryGetValue(SessionKey(kind, name), out var session)
            ? (T)session
            : throw new DslRuntimeException($"No open {kind} session named '{name}'. Open it first with {kind} --action:open --session:{name}");

    /// <summary>Forgets a session and disposes it (unsaved changes are discarded).</summary>
    public void CloseSession(string kind, string name)
    {
        if (_sessions.Remove(SessionKey(kind, name), out var session) && session is IDisposable disposable) disposable.Dispose();
    }

    /// <summary>Disposes every per-run resource and open session; failures are logged, never thrown.</summary>
    public async ValueTask DisposeResourcesAsync()
    {
        foreach (var resource in _resources.Values.Concat(_sessions.Values))
        {
            try
            {
                if (resource is IAsyncDisposable asyncDisposable) await asyncDisposable.DisposeAsync();
                else if (resource is IDisposable disposable) disposable.Dispose();
            }
            catch (Exception exception)
            {
                Log(ExecutionLogLevel.Warning, $"Cleanup of {resource.GetType().Name} failed: {exception.Message}");
            }
        }
        _resources.Clear();
        _sessions.Clear();
    }

    public void Log(ExecutionLogLevel level, string message) =>
        _logSink.Write(new ExecutionLogEntry(DateTimeOffset.Now, level, Secrets.Redact(message), CurrentCommand?.Line, CurrentCommand?.Type));

    public bool HasVariable(string name) => _variables.ContainsKey(name);

    public void SetVariable(string name, object? value) =>
        _variables[name] = name.Equals(SystemVariables.Name, StringComparison.OrdinalIgnoreCase) || name.Equals(GlobalValues.Name, StringComparison.OrdinalIgnoreCase)
            ? throw new DslRuntimeException($"${name}$ is a built-in variable and cannot be assigned")
            : value;

    /// <summary>
    /// Runs <paramref name="action"/> with the variable <paramref name="name"/> set to <paramref name="value"/>
    /// (e.g. <c>$row$</c> while <c>datatable --action:addcolumn</c> calculates a row); its previous value,
    /// or its absence, is restored afterwards.
    /// </summary>
    public T WithVariable<T>(string name, object? value, Func<T> action)
    {
        var existed = _variables.TryGetValue(name, out var previous);
        _variables[name] = value;
        try
        {
            return action();
        }
        finally
        {
            if (existed) _variables[name] = previous;
            else _variables.Remove(name);
        }
    }

    public object? GetVariable(string name) =>
        _variables.TryGetValue(name, out var value) ? value
        : name.Equals(SystemVariables.Name, StringComparison.OrdinalIgnoreCase) ? _system ??= new SystemVariables(this)
        : name.Equals(GlobalValues.Name, StringComparison.OrdinalIgnoreCase) ? Globals
        : throw new DslRuntimeException($"Variable '${name}$' is not defined");

    /// <summary>Resolves <c>$name$</c>, <c>$record.Property$</c> and <c>$list[0]$</c> (any combination).</summary>
    public object? ResolveReference(string reference)
    {
        var match = Regex.Match(reference, @"^\$([A-Za-z_][A-Za-z0-9_]*)(.*)\$$");
        if (!match.Success) throw new DslRuntimeException($"'{reference}' is not a variable reference");

        var value = GetVariable(match.Groups[1].Value);
        foreach (Match part in Regex.Matches(match.Groups[2].Value, @"\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]"))
        {
            value = part.Groups[1].Success ? Member(value, part.Groups[1].Value, reference) : Index(value, int.Parse(part.Groups[2].Value), reference);
        }
        return value;
    }

    private static object? Member(object? target, string name, string reference)
    {
        if (target is IDictionary<string, object?> record)
        {
            if (record.TryGetValue(name, out var value)) return value;
            var match = record.Keys.FirstOrDefault(key => key.Equals(name, StringComparison.OrdinalIgnoreCase));
            if (match is not null) return record[match];
        }
        if (target is IDictionary<string, object?> credential
            && credential.TryGetValue("Kind", out var kind) && Equals(kind, "credential")
            && (name.Equals("Password", StringComparison.OrdinalIgnoreCase) || name.Equals("Username", StringComparison.OrdinalIgnoreCase)))
        {
            throw new DslRuntimeException($"'{reference}': vault credentials need a connection to the Botream server");
        }
        // Lists, data tables and dictionaries (unless the dictionary has a key named Count).
        if (target is ICollection collection && name.Equals("Count", StringComparison.OrdinalIgnoreCase)) return (decimal)collection.Count;
        if (target is string text && name.Equals("Length", StringComparison.OrdinalIgnoreCase)) return (decimal)text.Length;
        throw new DslRuntimeException($"'{reference}': property '{name}' does not exist");
    }

    private static object? Index(object? target, int index, string reference) => target switch
    {
        IList list when index < list.Count => list[index],
        IList list => throw new DslRuntimeException($"'{reference}': index {index} is out of range (count {list.Count})"),
        _ => throw new DslRuntimeException($"'{reference}' is not a list"),
    };

    /// <summary>
    /// Value of a raw parameter: a lone reference (<c>$items$</c>) returns the object itself,
    /// anything else is text with references interpolated.
    /// </summary>
    public object? Evaluate(string raw)
    {
        var match = ReferencePattern().Match(raw);
        return match.Success && match.Index == 0 && match.Length == raw.Length ? ResolveReference(raw) : Interpolate(raw);
    }

    /// <summary>True when the raw param is exactly one reference (<c>$items$</c>, <c>$order.Total$</c>), which keeps its type.</summary>
    public static bool IsLoneReference(string raw)
    {
        var match = ReferencePattern().Match(raw);
        return match.Success && match.Index == 0 && match.Length == raw.Length;
    }

    /// <summary>
    /// Evaluates a param the way a typed value is expected: a lone reference keeps its type,
    /// literal text is read as a literal (<see cref="ValueConverter.InferLiteral"/>), so
    /// <c>0.18</c> is a number and <c>true</c> a boolean.
    /// </summary>
    public object? EvaluateTyped(string raw)
    {
        var value = Evaluate(raw);
        return value is string text && !IsLoneReference(raw.Trim()) ? ValueConverter.InferLiteral(text) : value;
    }

    /// <summary>
    /// Calculates a formula (<c>=$price$ * 1.2</c>, see <see cref="Expressions.Formula"/>); the result keeps its type.
    /// </summary>
    public object? EvaluateFormula(string raw) => Expressions.Formula.Evaluate(raw, this);

    /// <summary>Replaces every <c>$reference$</c> in the text with its text value.</summary>
    public string Interpolate(string raw) =>
        raw.Contains('$') ? ReferencePattern().Replace(raw, match => ValueConverter.ToText(ResolveReference(match.Value))) : raw;
}
