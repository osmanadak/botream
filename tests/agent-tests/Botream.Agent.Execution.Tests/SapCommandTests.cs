using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public class SapCommandTests
{
    private sealed class FakeSession : ISapSession
    {
        public List<string> Calls { get; } = [];
        public Dictionary<string, string> Fields { get; } = new() { ["wnd[0]/usr/txtVBELN"] = "4711" };
        public bool Closed { get; private set; }
        public bool Disposed { get; private set; }
        public SapStatus Status { get; set; } = new("S", "Order 4711 saved");

        public string Description => "PRD / 100";

        public void StartTransaction(string code) => Calls.Add($"tx {code}");

        public void SetText(string id, string value)
        {
            if (!id.StartsWith("wnd[", StringComparison.Ordinal)) throw new InvalidOperationException($"SAP has no component {id}");
            Calls.Add($"set {id}={value}");
            Fields[id] = value;
        }

        public string GetText(string id) => Fields.TryGetValue(id, out var value) ? value : throw new InvalidOperationException($"SAP has no component {id} on the screen");

        public void Press(string id) => Calls.Add($"press {id}");

        public void Select(string id) => Calls.Add($"select {id}");

        public void SetChecked(string id, bool value) => Calls.Add($"check {id}={value}");

        public void SetComboValue(string id, string value) => Calls.Add($"combo {id}={value}");

        public void SetFocus(string id) => Calls.Add($"focus {id}");

        public void DoubleClick(string id, int? row, string? column) => Calls.Add($"dbl {id} {row} {column}");

        public void SelectRows(string id, IReadOnlyList<int> rows) => Calls.Add($"rows {id} {string.Join(",", rows)}");

        public void SendKey(int key, string window) => Calls.Add($"key {key} {window}");

        public bool Exists(string id) => Fields.ContainsKey(id);

        public string? GetProperty(string id, string property) => $"{property} of {id}";

        public SapTable GetTable(string id, int maxRows) =>
            new(["Order", "Date", "Date"], [["4711", "01.10.2026", "02.10.2026"], ["4712", "03.10.2026", "04.10.2026"]]);

        public SapStatus StatusBar() => Status;

        public string WindowTitle(string window) => window == "wnd[1]" ? "Information" : "Create Sales Order";

        public void Close()
        {
            Closed = true;
            Calls.Add("close");
        }

        public void Dispose() => Disposed = true;
    }

    private sealed class FakeSap : ISapGui
    {
        public FakeSession Session { get; } = new();
        public SapLogon? Logon { get; private set; }
        public (string? Connection, int Index)? Attached { get; private set; }

        public Task<ISapSession> LogonAsync(SapLogon logon, TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (logon.Password != "s3cret") throw new InvalidOperationException($"SAP did not sign {logon.User} in: Name or password is incorrect");
            Logon = logon;
            return Task.FromResult<ISapSession>(Session);
        }

        public ISapSession Attach(string? connection, int index)
        {
            Attached = (connection, index);
            return Session;
        }

        public SapElement? ElementAt(int x, int y) => null;
    }

    private static CommandNode Credential(string password = "s3cret") =>
        Cmd("set", P("name", "sapUser"), P("type", "record"), P("value", $$"""{"Username": "RPA_USER", "Password": "{{password}}"}"""));

    [Fact]
    public async Task Signs_in_runs_a_transaction_and_signs_off_when_the_run_ends()
    {
        var sap = new FakeSap();
        var (result, context, log) = await RunAsync(
        [
            Credential(),
            Cmd("sap", P("action", "logon"), P("connection", "PRD - Production"), P("client", "100"), P("credential", "$sapUser$"), P("language", "TR")),
            Cmd("sap", P("action", "starttransaction"), P("transaction", "/nVA01")),
            Cmd("sap", P("action", "settext"), P("id", "/app/con[0]/ses[0]/wnd[0]/usr/ctxtVBAK-AUART"), P("value", "OR")),
            Cmd("sap", P("action", "sendkey"), P("key", "Enter")),
            Cmd("sap", P("action", "sendkey"), P("key", "Shift+F3"), P("window", "wnd[1]")),
            Cmd("sap", P("action", "press"), P("id", "wnd[0]/tbar[1]/btn[8]")),
            Cmd("sap", P("action", "setcheckbox"), P("id", "wnd[0]/usr/chkX"), P("value", "false")),
            Cmd("sap", P("action", "setcombo"), P("id", "wnd[0]/usr/cmbY"), P("value", "02")),
            Cmd("sap", P("action", "doubleclick"), P("id", "wnd[0]/usr/cntlGRID/shellcont/shell"), P("row", "2"), P("column", "VBELN")),
            Cmd("sap", P("action", "selectrows"), P("id", "wnd[0]/usr/cntlGRID/shellcont/shell"), P("rows", "0, 3")),
            Cmd("sap", P("action", "gettext"), P("id", "wnd[0]/usr/txtVBELN"), P("output", "order")),
            Cmd("sap", P("action", "exists"), P("id", "wnd[0]/usr/txtNOPE"), P("output", "there")),
            Cmd("sap", P("action", "getstatusbar"), P("failonerror", "true"), P("output", "status")),
            Cmd("sap", P("action", "windowtitle"), P("window", "wnd[1]"), P("output", "title")),
            Cmd("sap", P("action", "gettable"), P("id", "wnd[0]/usr/cntlGRID/shellcont/shell"), P("output", "orders")),
        ], engine: CreateEngine(new SapExecutor(sap)));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(new SapLogon("PRD - Production", "100", "RPA_USER", "s3cret", "TR", SapMultipleLogon.Continue), sap.Logon);
        Assert.Equal(
        [
            "tx VA01", "set wnd[0]/usr/ctxtVBAK-AUART=OR", "key 0 wnd[0]", "key 15 wnd[1]", "press wnd[0]/tbar[1]/btn[8]", "check wnd[0]/usr/chkX=False",
            "combo wnd[0]/usr/cmbY=02", "dbl wnd[0]/usr/cntlGRID/shellcont/shell 2 VBELN", "rows wnd[0]/usr/cntlGRID/shellcont/shell 0,3", "close",
        ], sap.Session.Calls);
        Assert.True(sap.Session.Closed);
        Assert.Equal("4711", context.GetVariable("order"));
        Assert.Equal(false, context.GetVariable("there"));
        Assert.Equal("Order 4711 saved", ((IDictionary<string, object?>)context.GetVariable("status")!)["Text"]);
        Assert.Equal("Information", context.GetVariable("title"));
        var table = (DataTableValue)context.GetVariable("orders")!;
        Assert.Equal(["Order", "Date", "Date 2"], table.Columns);
        Assert.Equal("02.10.2026", ((IDictionary<string, object?>)table[0]!)["Date 2"]);
        Assert.Contains("Signed in to SAP PRD / 100 as RPA_USER", log.Messages(ExecutionLogLevel.Info));
        Assert.All(log.Messages(), message => Assert.DoesNotContain("s3cret", message));
    }

    [Fact]
    public async Task An_attached_session_stays_open_and_errors_become_task_errors()
    {
        var sap = new FakeSap();
        sap.Session.Status = new SapStatus("E", "Enter a sold-to party");
        var engine = CreateEngine(new SapExecutor(sap));
        var (result, _, _) = await RunAsync(
        [
            Cmd("sap", P("action", "attach"), P("connection", "PRD*"), P("sessionindex", "2"), P("session", "Mine")),
            Cmd("sap", P("action", "getstatusbar"), P("session", "Mine"), P("failonerror", "true")),
        ], engine: engine);
        Assert.Equal(("PRD*", 1), sap.Attached);
        Assert.Equal("SAP: Enter a sold-to party", result.Error!.Message);
        Assert.False(sap.Session.Closed);
        Assert.True(sap.Session.Disposed);

        var (missing, _, _) = await RunAsync([Cmd("sap", P("action", "attach")), Cmd("sap", P("action", "gettext"), P("id", "wnd[0]/usr/txtX"), P("output", "x"))], engine: engine);
        Assert.Equal("SAP has no component wnd[0]/usr/txtX on the screen", missing.Error!.Message);

        var (refused, _, _) = await RunAsync([Credential("wrong"), Cmd("sap", P("action", "logon"), P("connection", "PRD"), P("client", "100"), P("credential", "$sapUser$"))], engine: engine);
        Assert.Contains("Name or password is incorrect", refused.Error!.Message);

        var (noSession, _, _) = await RunAsync([Cmd("sap", P("action", "press"), P("id", "wnd[0]/tbar[0]/btn[11]"))], engine: engine);
        Assert.Contains("No open sap session named 'SAP'", noSession.Error!.Message);

        var (noSap, _, _) = await RunAsync([Cmd("sap", P("action", "attach"))], engine: CreateEngine(new SapExecutor(null)));
        Assert.Contains("SAP GUI scripting is not available", noSap.Error!.Message);
    }

    [Theory]
    [InlineData("Enter", 0)]
    [InlineData("F8", 8)]
    [InlineData("shift+f3", 15)]
    [InlineData("Ctrl + F1", 25)]
    [InlineData("Save", 11)]
    [InlineData("Back", 3)]
    [InlineData("71", 71)]
    public void Reads_function_key_names(string key, int code) => Assert.Equal(code, SapExecutor.Key(key));

    [Theory]
    [InlineData("VA01", "VA01")]
    [InlineData("/nva01", "VA01")]
    [InlineData(" /oME21N ", "ME21N")]
    [InlineData("NACE", "NACE")]
    public void Reads_transaction_codes(string text, string code) => Assert.Equal(code, SapExecutor.TransactionCode(text));
}
