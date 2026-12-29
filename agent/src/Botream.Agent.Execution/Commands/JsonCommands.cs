using System.Collections;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>json --action:parse|readfile|getvalue|setvalue|remove|count|keys|stringify|writefile|todatatable</c>.
/// Works on JSON held in variables (records and lists, e.g. <c>$response.Json$</c> from restapi) or
/// on JSON text; <c>--path</c> addresses a part of it (<see cref="JsonData"/>).
/// </summary>
public sealed class JsonExecutor : ICommandExecutor
{
    public string CommandType => "json";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "parse":
                Web.SetOutput(command, context, JsonData.Parse(command.Text(context, "text")), required: true);
                break;
            case "readfile":
                var file = Path.GetFullPath(command.Text(context, "file"));
                if (!File.Exists(file)) throw new DslRuntimeException($"JSON file not found: {file}");
                Web.SetOutput(command, context, JsonData.Parse(await File.ReadAllTextAsync(file, FileSystem.Encoding(command, context), cancellationToken)), required: true);
                break;
            case "getvalue":
                var source = Source(command, context);
                var path = command.Text(context, "path");
                object? value;
                if (command.Param("default") is null) value = JsonData.Get(source, path);
                else if (!JsonData.TryGet(source, path, out value) || value is null) value = command.Value(context, "default");
                Web.SetOutput(command, context, value, required: true);
                break;
            case "setvalue":
            {
                var name = command.Text(context, "name");
                var updated = JsonData.Set(Target(name, context), command.Text(context, "path"), TypedValue(command, context));
                context.SetVariable(name, updated);
                break;
            }
            case "remove":
            {
                var name = command.Text(context, "name");
                var target = Target(name, context);
                if (!JsonData.Remove(target, command.Text(context, "path")))
                {
                    context.Log(ExecutionLogLevel.Debug, $"Nothing to remove at '{command.Text(context, "path")}'");
                }
                context.SetVariable(name, target);
                break;
            }
            case "count":
                Web.SetOutput(command, context, JsonData.Get(Source(command, context), OptionalPath(command, context)) switch
                {
                    IDictionary<string, object?> record => (decimal)record.Count,
                    IList list => (decimal)list.Count,
                    null => 0m,
                    var other => throw new DslRuntimeException($"count needs an array or object, found {JsonData.Describe(other)}"),
                }, required: true);
                break;
            case "keys":
                Web.SetOutput(command, context, JsonData.Get(Source(command, context), OptionalPath(command, context)) is IDictionary<string, object?> keyed
                    ? keyed.Keys.Select(key => (object?)key).ToList()
                    : throw new DslRuntimeException("keys needs a JSON object"), required: true);
                break;
            case "stringify":
                Web.SetOutput(command, context, JsonData.Serialize(Source(command, context), command.Bool(context, "indent", false)), required: true);
                break;
            case "writefile":
                var destination = Path.GetFullPath(command.Text(context, "file"));
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                await File.WriteAllTextAsync(destination, JsonData.Serialize(Source(command, context), command.Bool(context, "indent", true)), FileSystem.Encoding(command, context), cancellationToken);
                break;
            case "todatatable":
                Web.SetOutput(command, context, JsonData.ToTable(JsonData.Get(Source(command, context), OptionalPath(command, context))), required: true);
                break;
            default:
                throw new DslRuntimeException($"Unknown json action '{command.Param("action")}'");
        }
    }

    /// <summary><c>--source</c>: a record/list, or JSON text that is parsed first.</summary>
    private static object? Source(CommandNode command, TaskExecutionContext context) =>
        command.Value(context, "source") switch
        {
            string text => JsonData.Parse(text),
            var value => value,
        };

    /// <summary>The variable <c>setvalue</c>/<c>remove</c> change in place; JSON text in it is parsed first.</summary>
    private static object? Target(string name, TaskExecutionContext context) =>
        context.HasVariable(name) && context.GetVariable(name) is { } value
            ? value is string text ? (text.Trim().Length == 0 ? null : JsonData.Parse(text)) : value
            : null;

    /// <summary>
    /// <c>--value</c> as it goes into the JSON. <c>--valuetype:auto</c> (default): a lone
    /// <c>$variable$</c> keeps its type; typed text becomes true/false, a number (not with leading
    /// zeros, so codes like 034 stay text), an object/array when it starts with { or [, else text.
    /// </summary>
    private static object? TypedValue(CommandNode command, TaskExecutionContext context)
    {
        var raw = command.Required("value");
        var value = command.Value(context, "value");
        var text = ValueConverter.ToText(value);
        switch (command.Text(context, "valuetype", "auto").ToLowerInvariant())
        {
            case "string":
                return text;
            case "number":
                return ValueConverter.ToNumber(value, "--value");
            case "boolean":
                return ValueConverter.ToBoolean(value, "--value");
            case "json":
                return value is string ? JsonData.Parse(text) : value;
            case "auto":
                // A formula already has its type; other text is read as a typed literal.
                return command.IsFormula("value") ? value : context.EvaluateTyped(raw);
            default:
                throw new DslRuntimeException($"Unknown --valuetype '{command.Param("valuetype")}'. Use auto, string, number, boolean or json.");
        }
    }

    private static string OptionalPath(CommandNode command, TaskExecutionContext context) => command.Text(context, "path", string.Empty);
}
