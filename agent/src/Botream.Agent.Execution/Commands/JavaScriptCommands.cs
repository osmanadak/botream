using System.Collections;
using System.Globalization;
using System.Text.RegularExpressions;
using Jint;
using Jint.Native;
using Jint.Native.Object;
using Jint.Runtime;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;
using JsEngine = Jint.Engine;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>javascript --code --inputs --output --timeout</c>: runs JavaScript (ES2023, Jint) inside the
/// agent for quick calculations and data shaping. <c>--inputs:"price=$price$,$items$"</c> become
/// global constants in the script; the value it <c>return</c>s goes to <c>--output</c> (objects as
/// records, arrays as lists). <c>console.log/info/warn/error</c> write to the execution log.
/// The script is sandboxed: no file, network or .NET access, and time, memory and recursion are limited.
/// </summary>
public sealed partial class JavaScriptExecutor : ICommandExecutor
{
    private const long MemoryLimitBytes = 256L * 1024 * 1024;
    private const int RecursionLimit = 1000;
    private const int StackSizeBytes = 64 * 1024 * 1024;
    private const int MaxDepth = 64;

    /// <summary>console.* in the script, backed by the host's <c>__botreamLog(level, text)</c>.</summary>
    private const string Prelude = """
        var console = (function (write) {
          function text(args) {
            return Array.prototype.map.call(args, function (value) {
              if (typeof value !== 'object' || value === null) return String(value);
              try { return JSON.stringify(value); } catch (e) { return String(value); }
            }).join(' ');
          }
          return {
            log: function () { write('info', text(arguments)); },
            info: function () { write('info', text(arguments)); },
            debug: function () { write('debug', text(arguments)); },
            warn: function () { write('warning', text(arguments)); },
            error: function () { write('error', text(arguments)); },
          };
        })(__botreamLog);
        """;

    [GeneratedRegex(@"^[A-Za-z_][A-Za-z0-9_]*$")]
    private static partial Regex Identifier();

    [GeneratedRegex(@"^\$([A-Za-z_][A-Za-z0-9_]*)\$$")]
    private static partial Regex SimpleReference();

    public string CommandType => "javascript";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        // The code is taken as written: `$` belongs to JavaScript (template literals, jQuery-style
        // names), task variables come in through --inputs.
        var code = command.Required("code");
        var inputs = Inputs(command, context);
        var timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 30));

        var output = await RunOnLargeStackAsync(() => Run(code, inputs, timeout, context, cancellationToken));
        if (command.Param("output") is { } outputName) context.SetVariable(outputName, output);
    }

    /// <summary>
    /// The interpreter uses the .NET stack for every JavaScript call. A thread with a large stack
    /// lets deep (but legal) recursion reach <see cref="RecursionLimit"/> and fail with a clear
    /// message, instead of overflowing the stack, which would end the whole agent process.
    /// </summary>
    private static Task<object?> RunOnLargeStackAsync(Func<object?> run)
    {
        var completion = new TaskCompletionSource<object?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            try
            {
                completion.SetResult(run());
            }
            catch (Exception exception)
            {
                completion.SetException(exception);
            }
        }, maxStackSize: StackSizeBytes)
        {
            IsBackground = true,
            Name = "Botream JavaScript",
        };
        thread.Start();
        return completion.Task;
    }

    private static object? Run(string code, List<(string Name, object? Value)> inputs, TimeSpan timeout, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        using var engine = new JsEngine(options => options
            .TimeoutInterval(timeout)
            .LimitMemory(MemoryLimitBytes)
            .LimitRecursion(RecursionLimit)
            .CancellationToken(cancellationToken)
            .Culture(CultureInfo.InvariantCulture)
            .LocalTimeZone(TimeZoneInfo.Local));

        engine.SetValue("__botreamLog", new Action<string, string>((level, text) => context.Log(Level(level), $"[javascript] {text}")));
        engine.Execute(Prelude);
        foreach (var (name, value) in inputs) engine.SetValue(name, ToJs(engine, value, 0));

        JsValue result;
        try
        {
            // Wrapped in a function so the script can `return`; the first line keeps its number.
            result = engine.Evaluate("(function () {" + code + "\n})()");
        }
        catch (ExecutionCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException(cancellationToken);
        }
        catch (TimeoutException)
        {
            throw new DslRuntimeException($"The script did not finish within {timeout.TotalSeconds:0.##}s (endless loop?). Raise --timeout if it needs longer.");
        }
        catch (MemoryLimitExceededException)
        {
            throw new DslRuntimeException($"The script used more than {MemoryLimitBytes / 1024 / 1024} MB of memory");
        }
        catch (RecursionDepthOverflowException)
        {
            throw new DslRuntimeException($"The script nested function calls more than {RecursionLimit} levels deep");
        }
        catch (JavaScriptException exception)
        {
            var line = exception.Location.Start.Line;
            throw new DslRuntimeException($"JavaScript error{(line > 0 ? $" on line {line}" : string.Empty)}: {exception.Message}");
        }

        return FromJs(result, 0);
    }

    /// <summary>
    /// <c>--inputs:"price=$price$,total=$order.Total$,rate=0.18"</c>; <c>$items$</c> alone is short for
    /// <c>items=$items$</c>. Values keep their type (numbers, lists, records...).
    /// </summary>
    private static List<(string Name, object? Value)> Inputs(CommandNode command, TaskExecutionContext context)
    {
        var inputs = new List<(string, object?)>();
        if (command.Param("inputs") is not { } raw) return inputs;
        foreach (var entry in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var separator = entry.IndexOf('=');
            string name, valueText;
            if (separator > 0)
            {
                name = entry[..separator].Trim();
                valueText = entry[(separator + 1)..].Trim();
            }
            else if (SimpleReference().Match(entry) is { Success: true } reference)
            {
                name = reference.Groups[1].Value;
                valueText = entry;
            }
            else
            {
                throw new DslRuntimeException($"--inputs entry '{entry}' must look like name=value or $variable$");
            }
            if (!Identifier().IsMatch(name) || name is "console" or "__botreamLog") throw new DslRuntimeException($"--inputs: '{name}' cannot be used as a JavaScript name");
            inputs.Add((name, context.EvaluateTyped(valueText)));
        }
        return inputs;
    }

    private static ExecutionLogLevel Level(string level) => level switch
    {
        "debug" => ExecutionLogLevel.Debug,
        "warning" => ExecutionLogLevel.Warning,
        "error" => ExecutionLogLevel.Error,
        _ => ExecutionLogLevel.Info,
    };

    /// <summary>DSL value → JavaScript: numbers, text, true/false, Date, arrays and plain objects.</summary>
    private static JsValue ToJs(JsEngine engine, object? value, int depth)
    {
        if (depth > MaxDepth) throw new DslRuntimeException($"--inputs: data is nested more than {MaxDepth} levels deep");
        switch (value)
        {
            case null:
                return JsValue.Null;
            case string or bool or DateTime:
                return JsValue.FromObject(engine, value);
            case decimal number:
                return new JsNumber((double)number);
            case IDictionary<string, object?> record:
                var obj = new JsObject(engine);
                foreach (var (key, item) in record) obj.Set(key, ToJs(engine, item, depth + 1));
                return obj;
            case IList list:
                return new JsArray(engine, list.Cast<object?>().Select(item => ToJs(engine, item, depth + 1)).ToArray());
            default:
                return ValueConverter.TryToNumber(value, out var converted) && value is not string
                    ? new JsNumber((double)converted)
                    : new JsString(ValueConverter.ToText(value));
        }
    }

    /// <summary>JavaScript → DSL value: objects become records, arrays lists, numbers decimals, Dates date/times.</summary>
    private static object? FromJs(JsValue value, int depth)
    {
        if (depth > MaxDepth) throw new DslRuntimeException($"The script returned data nested more than {MaxDepth} levels deep (a circular object?)");
        if (value.IsUndefined() || value.IsNull()) return null;
        if (value.IsBoolean()) return value.AsBoolean();
        if (value.IsString()) return value.AsString();
        if (value.IsNumber())
        {
            var number = value.AsNumber();
            if (double.IsNaN(number) || double.IsInfinity(number)) return number.ToString(CultureInfo.InvariantCulture);
            try
            {
                return (decimal)number;
            }
            catch (OverflowException)
            {
                return number.ToString("R", CultureInfo.InvariantCulture);
            }
        }
        if (value.IsDate()) return value.AsDate().ToDateTime().ToLocalTime();
        if (value.IsArray()) return value.AsArray().Select(item => FromJs(item, depth + 1)).ToList();
        if (value is ObjectInstance obj && !value.IsCallable())
        {
            var record = ValueConverter.NewRecord();
            foreach (var (key, descriptor) in obj.GetOwnProperties())
            {
                if (!key.IsString() || !descriptor.Enumerable) continue;
                var item = obj.Get(key);
                if (!item.IsCallable()) record[key.AsString()] = FromJs(item, depth + 1);
            }
            return record;
        }
        return value.ToString();
    }
}
