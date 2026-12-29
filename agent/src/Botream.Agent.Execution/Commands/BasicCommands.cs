using Botream.Agent.Core.Interfaces;
using System.Text;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary><c>comment</c>: documentation only.</summary>
public sealed class CommentExecutor : ICommandExecutor
{
    public string CommandType => "comment";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary><c>log --message --level</c></summary>
public sealed class LogExecutor : ICommandExecutor
{
    public string CommandType => "log";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var level = command.Text(context, "level", "info").ToLowerInvariant() switch
        {
            "debug" => ExecutionLogLevel.Debug,
            "warning" => ExecutionLogLevel.Warning,
            "error" => ExecutionLogLevel.Error,
            _ => ExecutionLogLevel.Info,
        };
        context.Log(level, command.Text(context, "message"));
        return Task.CompletedTask;
    }
}

/// <summary><c>logtofile --file --text --timestamp --timestampformat --append --encoding</c></summary>
public sealed class LogToFileExecutor : ICommandExecutor
{
    public string CommandType => "logtofile";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var path = command.Text(context, "file");
        var text = command.Text(context, "text");
        if (command.Bool(context, "timestamp", false))
        {
            text = $"{DateTime.Now.ToString(command.Text(context, "timestampformat", ValueConverter.DateTimeFormat))} {text}";
        }
        var encodingName = command.Text(context, "encoding", "utf-8");
        // Plain UTF-8 without a byte-order mark: log files are read by other tools.
        var encoding = encodingName.Replace("-", string.Empty).Equals("utf8", StringComparison.OrdinalIgnoreCase)
            ? new UTF8Encoding(encoderShouldEmitUTF8Identifier: false)
            : Encoding.GetEncoding(encodingName);
        var directory = Path.GetDirectoryName(Path.GetFullPath(path));
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);

        var line = text + Environment.NewLine;
        if (command.Bool(context, "append", true)) await File.AppendAllTextAsync(path, line, encoding, cancellationToken);
        else await File.WriteAllTextAsync(path, line, encoding, cancellationToken);
    }
}

/// <summary>
/// <c>messagebox --title --message --buttons:ok|yesno|okcancel|yesnocancel --autoclose --output</c>: waits for the
/// person at the machine; the output is <c>ok</c>, <c>yes</c>, <c>no</c>, <c>cancel</c> or <c>timeout</c>.
/// </summary>
public sealed class MessageBoxExecutor(IUserPrompt? prompt = null) : ICommandExecutor
{
    public string CommandType => "messagebox";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (prompt is null)
        {
            throw new CommandNotSupportedException("messagebox needs the Botream Agent tray app; the Windows service has no desktop to show dialogs on");
        }
        var buttons = command.Text(context, "buttons", "ok").ToLowerInvariant() switch
        {
            "ok" => MessageButtons.Ok,
            "yesno" => MessageButtons.YesNo,
            "okcancel" => MessageButtons.OkCancel,
            "yesnocancel" => MessageButtons.YesNoCancel,
            var other => throw new DslRuntimeException($"Unknown --buttons '{other}'. Use ok, yesno, okcancel or yesnocancel"),
        };
        TimeSpan? autoClose = null;
        if (command.Param("autoclose") is not null)
        {
            var seconds = command.Number(context, "autoclose");
            if (seconds <= 0) throw new DslRuntimeException("--autoclose must be a number of seconds greater than 0");
            autoClose = TimeSpan.FromSeconds((double)seconds);
        }
        var choice = await prompt.ShowMessageAsync(Title(command, context), command.Text(context, "message"), buttons, autoClose, cancellationToken);
        context.Log(ExecutionLogLevel.Info, $"Message box answered: {choice}");
        if (command.Param("output") is { } output) context.SetVariable(output, choice);
    }

    /// <summary>An empty or omitted --title shows "Message Box".</summary>
    private static string Title(CommandNode command, TaskExecutionContext context)
    {
        var title = command.Text(context, "title", string.Empty).Trim();
        return title.Length > 0 ? title : "Message Box";
    }
}

/// <summary>
/// <c>prompt --title --message --type:text|password|number|choice|file|folder --options --default --output</c>:
/// asks the person at the machine for a value. Cancelling the dialog fails the command (a
/// <c>try</c> block can handle it); a password is masked in logs like vault secrets.
/// </summary>
public sealed class PromptExecutor(IUserPrompt? prompt = null) : ICommandExecutor
{
    public string CommandType => "prompt";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (prompt is null)
        {
            throw new CommandNotSupportedException("prompt needs the Botream Agent tray app; the Windows service has no desktop to show dialogs on");
        }
        var output = command.Required("output");
        var typeName = command.Text(context, "type", "text");
        if (!Enum.TryParse<PromptKind>(typeName, ignoreCase: true, out var kind) || !Enum.IsDefined(kind))
        {
            throw new DslRuntimeException($"Unknown --type '{typeName}'. Use text, password, number, choice, file or folder");
        }
        var options = Options(command, context);
        if (kind == PromptKind.Choice && options.Count == 0) throw new DslRuntimeException("--type:choice needs --options");

        var title = command.Text(context, "title", string.Empty).Trim();
        var request = new PromptRequest(
            title.Length > 0 ? title : "Botream",
            command.Text(context, "message"),
            kind,
            command.Param("default") is null ? null : command.Text(context, "default"),
            options);
        var answer = await prompt.AskAsync(request, cancellationToken) ?? throw new DslRuntimeException("The prompt was cancelled by the user");

        if (kind == PromptKind.Password && answer.Length > 0) context.Secrets.Add(answer);
        context.SetVariable(output, kind == PromptKind.Number ? ValueConverter.ToNumber(answer, "the entered value") : answer);
        context.Log(ExecutionLogLevel.Info, kind == PromptKind.Password ? "Prompt answered" : $"Prompt answered: {answer}");
    }

    /// <summary><c>--options</c>: a list variable, or choices separated by commas.</summary>
    private static List<string> Options(CommandNode command, TaskExecutionContext context) =>
        (command.Param("options") is null ? null : command.Value(context, "options")) switch
        {
            null => [],
            string text => Credentials.SplitList(text).ToList(),
            System.Collections.IEnumerable items => items.Cast<object?>().Select(ValueConverter.ToText).ToList(),
            var other => [ValueConverter.ToText(other)],
        };
}

/// <summary><c>delay --seconds | --milliseconds</c></summary>
public sealed class DelayExecutor : ICommandExecutor
{
    public string CommandType => "delay";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var milliseconds = command.Param("milliseconds") is not null
            ? command.Number(context, "milliseconds")
            : command.Number(context, "seconds") * 1000;
        if (milliseconds < 0) throw new DslRuntimeException("Delay cannot be negative");
        return Task.Delay(TimeSpan.FromMilliseconds((double)milliseconds), cancellationToken);
    }
}

/// <summary>
/// <c>set --name --type --value</c> (plus window/credential references). A credential is fetched
/// from its vault when the set runs (through the server) and its password is registered as a
/// secret, so it is masked in logs, errors and outputs.
/// </summary>
public sealed class SetExecutor(ICredentialProvider? credentials = null) : ICommandExecutor
{
    public string CommandType => "set";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var name = command.Required("name");
        var type = command.Param("type")?.ToLowerInvariant();
        object? value;
        switch (type)
        {
            case "window":
                var window = ValueConverter.NewRecord();
                window["Kind"] = "window";
                window["Path"] = command.Text(context, "path", string.Empty);
                window["Title"] = command.Text(context, "title", string.Empty);
                value = window;
                break;
            case "credential":
                var credential = ValueConverter.NewRecord();
                credential["Kind"] = "credential";
                credential["Vault"] = command.Text(context, "vault");
                credential["Credential"] = command.Text(context, "credential");
                // Without a server connection the reference stays unresolved; using it then fails clearly.
                if (credentials is not null)
                {
                    var secret = await credentials.GetAsync((string)credential["Vault"]!, (string)credential["Credential"]!, cancellationToken);
                    context.Secrets.Add(secret.Password);
                    credential["Username"] = secret.Username;
                    credential["Password"] = secret.Password;
                    context.Log(ExecutionLogLevel.Debug, $"Credential '{credential["Credential"]}' read from vault '{credential["Vault"]}'");
                }
                value = credential;
                break;
            case null:
                // Re-assignment keeps the existing variable's type when it has an obvious one.
                var raw = command.Value(context, "value");
                value = context.HasVariable(name) ? ConvertLike(context.GetVariable(name), raw) : raw;
                break;
            default:
                value = ValueConverter.ToType(command.Value(context, "value"), type);
                break;
        }
        context.SetVariable(name, value);
    }

    private static object? ConvertLike(object? existing, object? value) => existing switch
    {
        decimal => ValueConverter.ToNumber(value),
        bool => ValueConverter.ToBoolean(value),
        DateTime => ValueConverter.ToDateTime(value),
        string => ValueConverter.ToText(value),
        _ => value,
    };
}

/// <summary><c>input --name --type --default --required</c>: takes the value passed in by the caller.</summary>
public sealed class InputExecutor : ICommandExecutor
{
    public string CommandType => "input";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var name = command.Required("name");
        var type = command.Required("type");
        object? value;
        if (context.Inputs.TryGetValue(name, out var provided) || TryGetIgnoreCase(context.Inputs, name, out provided)) value = provided;
        else if (command.Param("default") is not null) value = command.Value(context, "default");
        else if (command.Bool(context, "required", true)) throw new DslRuntimeException($"Required input '{name}' was not provided");
        else value = null;

        context.SetVariable(name, ValueConverter.ToType(value, type));
        return Task.CompletedTask;
    }

    private static bool TryGetIgnoreCase(IReadOnlyDictionary<string, object?> inputs, string name, out object? value)
    {
        foreach (var (key, candidate) in inputs)
        {
            if (!key.Equals(name, StringComparison.OrdinalIgnoreCase)) continue;
            value = candidate;
            return true;
        }
        value = null;
        return false;
    }
}

/// <summary><c>output --name --type</c>: declares a value returned to the caller.</summary>
public sealed class OutputExecutor : ICommandExecutor
{
    public string CommandType => "output";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var name = command.Required("name");
        context.DeclaredOutputs.Add(name);
        if (!context.HasVariable(name)) context.SetVariable(name, ValueConverter.ToType(null, command.Required("type")));
        return Task.CompletedTask;
    }
}
