using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>sap --action:…</c>: SAP GUI for Windows through SAP GUI Scripting. <c>logon</c> / <c>attach</c>
/// open a named session (default "SAP"); the other actions work in it by component id. A session
/// opened by logon is signed off when the run ends.
/// </summary>
public sealed class SapExecutor(ISapGui? sap, ICredentialProvider? credentials = null) : ICommandExecutor
{
    public const string SessionKind = "sap";

    /// <summary>SAP's virtual keys by name (the function keys and the toolbar buttons that use them).</summary>
    private static readonly Dictionary<string, int> Keys = BuildKeys();

    public string CommandType => "sap";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var gui = sap ?? throw new CommandNotSupportedException("SAP GUI scripting is not available on this agent");
        var action = command.Required("action").ToLowerInvariant();
        var name = command.Param("session") is null ? "SAP" : command.Text(context, "session").Trim();
        if (name.Length == 0) name = "SAP";
        try
        {
            switch (action)
            {
                case "logon":
                {
                    var secret = await Credentials.ResolveAsync(command.Value(context, "credential"), credentials, cancellationToken);
                    context.Secrets.Add(secret.Password);
                    var multiple = command.Param("multiplelogon") is null ? "continue" : command.Text(context, "multiplelogon").Trim().ToLowerInvariant();
                    var logon = new SapLogon(
                        command.Text(context, "connection").Trim(),
                        command.Text(context, "client").Trim(),
                        secret.Username,
                        secret.Password,
                        command.Param("language") is null ? null : command.Text(context, "language").Trim(),
                        multiple switch
                        {
                            "continue" => SapMultipleLogon.Continue,
                            "endothers" => SapMultipleLogon.EndOthers,
                            "fail" => SapMultipleLogon.Fail,
                            _ => throw new DslRuntimeException($"Unknown --multiplelogon '{multiple}'. Use continue, endothers or fail"),
                        });
                    var session = await gui.LogonAsync(logon, DesktopParams.Timeout(command, context, 60), cancellationToken);
                    context.OpenSession(SessionKind, name, new OwnedSession(session));
                    context.Log(ExecutionLogLevel.Info, $"Signed in to SAP {session.Description} as {logon.User}");
                    return;
                }
                case "attach":
                {
                    var connection = command.Param("connection") is null ? null : command.Text(context, "connection").Trim();
                    var index = (int)command.Number(context, "sessionindex", 1);
                    if (index < 1) throw new DslRuntimeException("--sessionindex starts at 1");
                    var session = gui.Attach(string.IsNullOrEmpty(connection) ? null : connection, index - 1);
                    context.OpenSession(SessionKind, name, new AttachedSession(session));
                    context.Log(ExecutionLogLevel.Info, $"Attached to SAP {session.Description}");
                    return;
                }
            }

            var holder = context.GetSession<SessionHolder>(SessionKind, name);
            var s = holder.Session;
            switch (action)
            {
                case "starttransaction":
                    s.StartTransaction(TransactionCode(command.Text(context, "transaction")));
                    break;
                case "settext":
                    s.SetText(Id(command, context), command.Text(context, "value"));
                    break;
                case "gettext":
                    Web.SetOutput(command, context, s.GetText(Id(command, context)), required: true);
                    break;
                case "press":
                    s.Press(Id(command, context));
                    break;
                case "select":
                    s.Select(Id(command, context));
                    break;
                case "setcheckbox":
                    s.SetChecked(Id(command, context), command.Bool(context, "value", true));
                    break;
                case "setcombo":
                    s.SetComboValue(Id(command, context), command.Text(context, "value").Trim());
                    break;
                case "setfocus":
                    s.SetFocus(Id(command, context));
                    break;
                case "sendkey":
                    s.SendKey(Key(command.Text(context, "key")), command.Param("window") is null ? "wnd[0]" : command.Text(context, "window").Trim());
                    break;
                case "doubleclick":
                    s.DoubleClick(Id(command, context), command.Param("row") is null ? null : (int)command.Number(context, "row"), command.Param("column") is null ? null : command.Text(context, "column").Trim());
                    break;
                case "selectrows":
                    s.SelectRows(Id(command, context), Rows(command.Value(context, "rows")));
                    break;
                case "exists":
                    Web.SetOutput(command, context, s.Exists(Id(command, context)), required: true);
                    break;
                case "getproperty":
                    Web.SetOutput(command, context, s.GetProperty(Id(command, context), command.Text(context, "property").Trim()), required: true);
                    break;
                case "gettable":
                {
                    var table = s.GetTable(Id(command, context), (int)command.Number(context, "maxrows", 10_000));
                    Web.SetOutput(command, context, ToDataTable(table), required: true);
                    context.Log(ExecutionLogLevel.Debug, $"{table.Rows.Count} row(s) read from SAP");
                    break;
                }
                case "getstatusbar":
                {
                    var status = s.StatusBar();
                    var record = ValueConverter.NewRecord();
                    record["Type"] = status.Type;
                    record["Text"] = status.Text;
                    Web.SetOutput(command, context, record);
                    if (command.Bool(context, "failonerror", false) && status.Type is "E" or "A") throw new DslRuntimeException($"SAP: {status.Text}");
                    break;
                }
                case "windowtitle":
                    Web.SetOutput(command, context, s.WindowTitle(command.Param("window") is null ? "wnd[0]" : command.Text(context, "window").Trim()), required: true);
                    break;
                case "logoff":
                    context.CloseSession(SessionKind, name);
                    break;
                default:
                    throw new DslRuntimeException($"Unknown sap action '{command.Param("action")}'");
            }
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message, exception);
        }
        catch (TimeoutException exception)
        {
            throw new DslRuntimeException(exception.Message, exception);
        }
    }

    /// <summary>VA01, /nVA01 and /oVA01 all start VA01 (SAP adds the prefix itself); NACE stays NACE.</summary>
    internal static string TransactionCode(string text)
    {
        var code = text.Trim();
        if (code.Length > 2 && code[0] == '/' && code[1] is 'n' or 'N' or 'o' or 'O') code = code[2..];
        return code.Length > 0 ? code.ToUpperInvariant() : throw new DslRuntimeException("--transaction is empty");
    }

    private static string Id(CommandNode command, TaskExecutionContext context)
    {
        var id = command.Text(context, "id").Trim();
        if (id.Length == 0) throw new DslRuntimeException("--id is empty");
        // Ids copied from a recorded script are often absolute (/app/con[0]/ses[0]/wnd[0]/…): the session part is dropped.
        var window = id.IndexOf("wnd[", StringComparison.Ordinal);
        return window > 0 ? id[window..] : id;
    }

    /// <summary><c>--key</c>: a name (Enter, F8, Shift+F3, Back, Save…) or SAP's virtual key number.</summary>
    internal static int Key(string text)
    {
        var key = text.Trim().Replace(" ", string.Empty, StringComparison.Ordinal);
        if (int.TryParse(key, out var number) && number is >= 0 and <= 99) return number;
        return Keys.TryGetValue(key, out var code)
            ? code
            : throw new DslRuntimeException($"Unknown --key '{text}'. Use Enter, F1–F12, Shift+F1–F12, Ctrl+F1–F12, Back, Exit, Cancel, Save, Execute or a number");
    }

    private static Dictionary<string, int> BuildKeys()
    {
        var keys = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) { ["Enter"] = 0, ["Back"] = 3, ["Execute"] = 8, ["Save"] = 11, ["Ctrl+S"] = 11, ["Cancel"] = 12, ["Exit"] = 15 };
        for (var i = 1; i <= 12; i++)
        {
            keys[$"F{i}"] = i;
            keys[$"Shift+F{i}"] = 12 + i;
            keys[$"Ctrl+F{i}"] = 24 + i;
            keys[$"Ctrl+Shift+F{i}"] = 36 + i;
        }
        return keys;
    }

    private static List<int> Rows(object? value)
    {
        IEnumerable<object?> items = value switch
        {
            IEnumerable<object?> list when value is not string => list,
            _ => ValueConverter.ToText(value).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
        };
        var rows = new List<int>();
        foreach (var item in items)
        {
            if (!ValueConverter.TryToNumber(item, out var number) || number < 0 || number != decimal.Truncate(number)) throw new DslRuntimeException($"--rows takes row numbers from 0, got '{ValueConverter.ToText(item)}'");
            rows.Add((int)number);
        }
        return rows.Count > 0 ? rows : throw new DslRuntimeException("--rows is empty");
    }

    private static DataTableValue ToDataTable(SapTable table)
    {
        // Column titles repeat in SAP (e.g. two "Date" columns): later ones get a number.
        var names = new List<string>();
        foreach (var title in table.Columns)
        {
            var name = string.IsNullOrWhiteSpace(title) ? $"Column{names.Count + 1}" : title.Trim();
            var unique = name;
            for (var n = 2; names.Contains(unique, StringComparer.OrdinalIgnoreCase); n++) unique = $"{name} {n}";
            names.Add(unique);
        }
        var result = new DataTableValue(names);
        foreach (var row in table.Rows)
        {
            var record = ValueConverter.NewRecord();
            for (var i = 0; i < names.Count; i++) record[names[i]] = i < row.Count ? row[i] : null;
            result.AddRow(record);
        }
        return result;
    }

    /// <summary>A session in the run's session list; disposing it ends what the run started.</summary>
    private abstract class SessionHolder(ISapSession session) : IDisposable
    {
        public ISapSession Session { get; } = session;

        public abstract void Dispose();
    }

    /// <summary>From logon: signed off when the run ends (or at logoff).</summary>
    private sealed class OwnedSession(ISapSession session) : SessionHolder(session)
    {
        public override void Dispose()
        {
            Session.Close();
            Session.Dispose();
        }
    }

    /// <summary>From attach: the person's own session stays open.</summary>
    private sealed class AttachedSession(ISapSession session) : SessionHolder(session)
    {
        public override void Dispose() => Session.Dispose();
    }
}
