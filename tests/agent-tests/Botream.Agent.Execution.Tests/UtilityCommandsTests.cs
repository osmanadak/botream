using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using MimeKit;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary><c>csv</c>, <c>zip</c>, <c>clipboard</c> and <c>process</c>, and how mail messages become records.</summary>
public sealed class UtilityCommandsTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "botream-util-" + Guid.NewGuid().ToString("N"));

    public UtilityCommandsTests() => Directory.CreateDirectory(_folder);

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private static Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunAsync(commands, engine: CreateEngine(new CsvExecutor(), new ZipExecutor(), new ClipboardExecutor(), new ProcessExecutor()));

    private string Write(string name, string content, Encoding? encoding = null)
    {
        var path = Path.Combine(_folder, name);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content, encoding ?? new UTF8Encoding(false));
        return path;
    }

    [Fact]
    public async Task Csv_is_read_into_a_data_table()
    {
        var semicolons = Write("orders.csv", "Müşteri;Tutar;Not\r\nAyşe;12,5;\"satır 1\r\nsatır 2\"\r\n\"Öz; Ltd\";40;\"\"\"acil\"\"\"\r\n\r\n");
        var noHeader = Write("plain.csv", "a,b\nc\n");
        var tabs = Write("tabs.tsv", "Name\tName\t\n1\t2\t3\n");
        var (result, context, log) = await Run(
            Cmd("csv", P("action", "read"), P("file", semicolons), P("output", "orders")),
            Cmd("csv", P("action", "read"), P("file", noHeader), P("header", "false"), P("output", "plain")),
            Cmd("csv", P("action", "read"), P("file", tabs), P("delimiter", "tab"), P("output", "tabs")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        var orders = (DataTableValue)context.GetVariable("orders")!;
        Assert.Equal(["Müşteri", "Tutar", "Not"], orders.Columns);
        Assert.Equal(2, orders.Count);
        var first = (Dictionary<string, object?>)orders[0]!;
        Assert.Equal("12,5", first["Tutar"]); // cells stay text, as written
        Assert.Equal("satır 1\r\nsatır 2", first["Not"]);
        var second = (Dictionary<string, object?>)orders[1]!;
        Assert.Equal("Öz; Ltd", second["Müşteri"]);
        Assert.Equal("\"acil\"", second["Not"]);

        var plain = (DataTableValue)context.GetVariable("plain")!;
        Assert.Equal(["Column1", "Column2"], plain.Columns);
        Assert.Equal(string.Empty, ((Dictionary<string, object?>)plain[1]!)["Column2"]);
        Assert.Equal(["Name", "Name_2", "Column3"], ((DataTableValue)context.GetVariable("tabs")!).Columns);
    }

    [Fact]
    public async Task Csv_is_written_quoted_and_appended_without_a_second_header()
    {
        var file = Path.Combine(_folder, "out", "people.csv");
        var (result, _, log) = await Run(
            Cmd("set", P("name", "people"), P("type", "datatable"), P("value", """{"columns": ["Name", "Note"], "rows": [["Ali", "a;b"], ["Ece \"E\"", 5]]}""")),
            Cmd("csv", P("action", "write"), P("data", "$people$"), P("file", file), P("delimiter", ";")),
            Cmd("csv", P("action", "write"), P("data", "$people$"), P("file", file), P("delimiter", ";"), P("append", "true")),
            Cmd("csv", P("action", "read"), P("file", file), P("output", "back")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal("Name;Note\r\nAli;\"a;b\"\r\n\"Ece \"\"E\"\"\";5\r\nAli;\"a;b\"\r\n\"Ece \"\"E\"\"\";5\r\n", File.ReadAllText(file));
    }

    [Fact]
    public async Task Zip_compresses_lists_and_extracts()
    {
        var report = Write("report.txt", "report");
        Write(@"data\a.txt", "a");
        Write(@"data\sub\b.txt", "b");
        var archive = Path.Combine(_folder, "data", "all.zip"); // inside a compressed folder: must not swallow itself
        var target = Path.Combine(_folder, "unpacked");
        var (result, context, log) = await Run(
            Cmd("zip", P("action", "compress"), P("source", $"{report}, {Path.Combine(_folder, "data")}"), P("destination", archive)),
            Cmd("zip", P("action", "compress"), P("source", $"{report}, {Path.Combine(_folder, "data")}"), P("destination", archive)),
            Cmd("zip", P("action", "list"), P("file", archive), P("output", "entries")),
            Cmd("zip", P("action", "extract"), P("file", archive), P("destination", target)));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(["data/a.txt", "data/sub/b.txt", "report.txt"], ((List<object?>)context.GetVariable("entries")!).Cast<string>().Order(StringComparer.Ordinal));
        Assert.Equal("b", File.ReadAllText(Path.Combine(target, "data", "sub", "b.txt")));
        Assert.Equal("report", File.ReadAllText(Path.Combine(target, "report.txt")));
        Assert.Empty(Directory.GetFiles(Path.Combine(_folder, "data"), "*.tmp-*"));
    }

    [Theory]
    [InlineData("csvmissing", "CSV file not found")]
    [InlineData("csvquote", "ends inside a quoted cell")]
    [InlineData("csvdelimiter", "Invalid --delimiter 'ab'")]
    [InlineData("zipsource", "File or folder not found")]
    [InlineData("zipbad", "Not a readable zip file")]
    public async Task Errors_say_what_is_wrong(string kind, string expected)
    {
        var broken = Write("broken.csv", "a,\"b\n");
        var notZip = Write("not.zip", "text");
        var command = kind switch
        {
            "csvmissing" => Cmd("csv", P("action", "read"), P("file", Path.Combine(_folder, "nope.csv")), P("output", "x")),
            "csvquote" => Cmd("csv", P("action", "read"), P("file", broken), P("output", "x")),
            "csvdelimiter" => Cmd("csv", P("action", "read"), P("file", broken), P("delimiter", "ab"), P("output", "x")),
            "zipsource" => Cmd("zip", P("action", "compress"), P("source", Path.Combine(_folder, "nope")), P("destination", Path.Combine(_folder, "x.zip"))),
            _ => Cmd("zip", P("action", "list"), P("file", notZip), P("output", "x")),
        };
        var (result, _, _) = await Run(command);
        Assert.Contains(expected, result.Error!.Message);
    }

    [Fact]
    public async Task Clipboard_text_round_trips()
    {
        var before = NativeClipboard.GetText();
        try
        {
            var (result, context, log) = await Run(
                Cmd("clipboard", P("action", "settext"), P("text", "Sipariş 42 – İzmir")),
                Cmd("clipboard", P("action", "gettext"), P("output", "copied")),
                Cmd("clipboard", P("action", "clear")),
                Cmd("clipboard", P("action", "gettext"), P("output", "empty")));

            Assert.True(result.Error is null, string.Join("\n", log.Messages()));
            Assert.Equal("Sipariş 42 – İzmir", context.GetVariable("copied"));
            Assert.Equal(string.Empty, context.GetVariable("empty"));
        }
        finally
        {
            NativeClipboard.SetText(before); // the developer's clipboard is theirs
        }
    }

    [Fact]
    public async Task Processes_are_found_listed_waited_for_and_stopped()
    {
        using var child = Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 60 127.0.0.1 > nul") { CreateNoWindow = true, UseShellExecute = false })!;
        try
        {
            var (result, context, log) = await Run(
                Cmd("process", P("action", "exists"), P("name", child.Id.ToString()), P("output", "running")),
                Cmd("process", P("action", "exists"), P("name", "CMD.exe"), P("output", "byName")),
                Cmd("process", P("action", "exists"), P("name", "no-such-program-*"), P("output", "missing")),
                Cmd("process", P("action", "list"), P("name", "cm?"), P("output", "list")),
                Cmd("process", P("action", "kill"), P("name", child.Id.ToString()), P("tree", "true"), P("output", "stopped")),
                Cmd("process", P("action", "waitexit"), P("name", child.Id.ToString()), P("timeout", "5")),
                Cmd("process", P("action", "kill"), P("name", "no-such-program"), P("output", "none")));

            Assert.True(result.Error is null, string.Join("\n", log.Messages()));
            Assert.Equal(true, context.GetVariable("running"));
            Assert.Equal(true, context.GetVariable("byName"));
            Assert.Equal(false, context.GetVariable("missing"));
            Assert.Contains((List<object?>)context.GetVariable("list")!, entry => (decimal)((Dictionary<string, object?>)entry!)["Id"]! == child.Id);
            Assert.Equal(1m, context.GetVariable("stopped"));
            Assert.Equal(0m, context.GetVariable("none"));
            Assert.True(child.HasExited);
        }
        finally
        {
            if (!child.HasExited) child.Kill(entireProcessTree: true);
        }
    }

    [Fact]
    public async Task Mail_messages_become_records_and_their_attachments_files()
    {
        var message = new MimeMessage();
        message.From.Add(new MailboxAddress("Ayşe Yılmaz", "ayse@example.com"));
        message.To.Add(MailboxAddress.Parse("robot@example.com"));
        message.To.Add(MailboxAddress.Parse("ops@example.com"));
        message.Subject = "Fatura 2026-001";
        message.Date = new DateTimeOffset(2026, 10, 1, 9, 30, 0, TimeSpan.Zero);
        var body = new BodyBuilder { TextBody = "Ekte.", HtmlBody = "<p>Ekte.</p>" };
        body.Attachments.Add("fatura.pdf", Encoding.ASCII.GetBytes("%PDF-fake"));
        body.Attachments.Add(@"..\..\evil.txt", Encoding.ASCII.GetBytes("x")); // the sender picks the name
        body.Attachments.Add("notes.txt", Encoding.ASCII.GetBytes("n"));
        message.Body = body.ToMessageBody();

        var record = Mailbox.ToRecord(message, 17, isRead: false);
        Assert.Equal(17m, record["Id"]);
        Assert.Equal("ayse@example.com", record["From"]);
        Assert.Equal("Ayşe Yılmaz", record["FromName"]);
        Assert.Equal("robot@example.com, ops@example.com", record["To"]);
        Assert.Equal("Fatura 2026-001", record["Subject"]);
        Assert.Equal("Ekte.", record["Body"]);
        Assert.Equal(false, record["IsRead"]);
        Assert.Equal(["fatura.pdf", "evil.txt", "notes.txt"], (List<object?>)record["Attachments"]!);

        var folder = Path.Combine(_folder, "attachments");
        var saved = await Mailbox.SaveAttachmentsAsync(message, folder, "*.txt", CancellationToken.None);
        Assert.Equal([Path.Combine(folder, "evil.txt"), Path.Combine(folder, "notes.txt")], saved); // inside the folder, whatever the name said
        var again = await Mailbox.SaveAttachmentsAsync(message, folder, "notes.*", CancellationToken.None);
        Assert.Equal(Path.Combine(folder, "notes (2).txt"), Assert.Single(again)); // nothing is overwritten
        Assert.Equal("%PDF-fake", File.ReadAllText((await Mailbox.SaveAttachmentsAsync(message, folder, "*.pdf", CancellationToken.None))[0]));
    }
}
