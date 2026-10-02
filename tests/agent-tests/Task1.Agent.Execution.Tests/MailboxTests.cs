using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using MimeKit;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Commands;
using static Task1.Agent.Execution.Tests.Dsl;

namespace Task1.Agent.Execution.Tests;

/// <summary>The IMAP actions of <c>mail</c> against a small in-process IMAP server.</summary>
public sealed class MailboxTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "task1-mail-" + Guid.NewGuid().ToString("N"));
    private readonly FakeImapServer _server = new();

    public MailboxTests()
    {
        Directory.CreateDirectory(_folder);
        _server.Add(1, seen: true, Message("old@example.com", "Old news", "Read already."));
        var invoice = new BodyBuilder { TextBody = "Invoice attached." };
        invoice.Attachments.Add("invoice.pdf", Encoding.ASCII.GetBytes("%PDF-fake"));
        _server.Add(2, seen: false, Message("billing@example.com", "Invoice 42", invoice));
    }

    public void Dispose()
    {
        _server.Dispose();
        Directory.Delete(_folder, recursive: true);
    }

    private static MimeMessage Message(string from, string subject, object body)
    {
        var message = new MimeMessage { Subject = subject };
        message.From.Add(MailboxAddress.Parse(from));
        message.To.Add(MailboxAddress.Parse("robot@example.com"));
        message.Body = body is BodyBuilder builder ? builder.ToMessageBody() : new TextPart("plain") { Text = (string)body };
        return message;
    }

    private (string, string)[] Imap(string action, params (string, string)[] more) =>
    [
        P("action", action), P("server", "127.0.0.1"), P("port", _server.Port.ToString()), P("ssl", "false"), P("credential", "$box$"), .. more,
    ];

    private Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunAsync(
            [Cmd("set", P("name", "box"), P("type", "record"), P("value", """{"Username": "robot", "Password": "s3cret"}""")), .. commands],
            engine: CreateEngine(new MailExecutor()));

    [Fact]
    public async Task Reads_unread_messages_and_saves_their_attachments()
    {
        var (result, context, log) = await Run(
            Cmd("mail", Imap("read", P("output", "unread"))),
            Cmd("mail", Imap("read", P("unread", "false"), P("subject", "Invoice"), P("output", "all"))),
            Cmd("mail", Imap("saveattachments", P("id", "$unread[0].Id$"), P("destination", _folder), P("output", "files"))));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()) + "\n" + string.Join("\n", _server.Commands));
        var message = (Dictionary<string, object?>)Assert.Single((List<object?>)context.GetVariable("unread")!)!;
        Assert.Equal(2m, message["Id"]);
        Assert.Equal("billing@example.com", message["From"]);
        Assert.Equal("Invoice 42", message["Subject"]);
        Assert.Equal("Invoice attached.", ((string)message["Body"]!).Trim());
        Assert.Equal(false, message["IsRead"]);
        Assert.Equal(["invoice.pdf"], (List<object?>)message["Attachments"]!);

        var all = ((List<object?>)context.GetVariable("all")!).Cast<Dictionary<string, object?>>().ToList();
        Assert.Equal([2m, 1m], all.Select(entry => entry["Id"])); // newest first
        Assert.Equal(true, all[1]["IsRead"]);
        Assert.Contains(_server.Commands, command => command.Contains("SEARCH", StringComparison.Ordinal) && command.Contains("SUBJECT", StringComparison.Ordinal) && command.Contains("Invoice", StringComparison.Ordinal));

        var file = (string)Assert.Single((List<object?>)context.GetVariable("files")!)!;
        Assert.Equal(Path.Combine(_folder, "invoice.pdf"), file);
        Assert.Equal("%PDF-fake", File.ReadAllText(file));
        Assert.Contains("LOGIN robot s3cret", _server.Commands.Select(command => command.Replace("\"", string.Empty)));
        Assert.DoesNotContain(_server.Commands, command => command.Contains("STORE", StringComparison.Ordinal)); // reading changes nothing
    }

    [Fact]
    public async Task Marks_moves_and_deletes_messages()
    {
        var (result, _, log) = await Run(
            Cmd("mail", Imap("read", P("markread", "true"), P("output", "unread"))),
            Cmd("mail", Imap("markread", P("id", "1"), P("read", "false"))),
            Cmd("mail", Imap("move", P("id", "2"), P("target", "Processed"))),
            Cmd("mail", Imap("delete", P("id", "1"))));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()) + "\n" + string.Join("\n", _server.Commands));
        var changes = _server.Commands.Where(command => Regex.IsMatch(command, "STORE|MOVE|EXPUNGE|COPY")).ToList();
        Assert.Contains(changes, command => Regex.IsMatch(command, @"UID STORE 2 \+FLAGS\.SILENT \(\\Seen\)"));
        Assert.Contains(changes, command => Regex.IsMatch(command, @"UID STORE 1 -FLAGS\.SILENT \(\\Seen\)"));
        Assert.Contains(changes, command => Regex.IsMatch(command, "UID MOVE 2 \"?Processed"));
        Assert.Contains(changes, command => Regex.IsMatch(command, @"UID STORE 1 \+FLAGS\.SILENT \(\\Deleted\)"));
        Assert.Contains(changes, command => command.Contains("UID EXPUNGE 1", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("missing", "No message with id 9 in INBOX")]
    [InlineData("badid", "--id must be the Id of a message")]
    [InlineData("login", "did not accept the user name or password")]
    public async Task Errors_say_what_is_wrong(string kind, string expected)
    {
        if (kind == "login") _server.RejectLogin = true;
        var command = kind switch
        {
            "missing" => Cmd("mail", Imap("delete", P("id", "9"))),
            "badid" => Cmd("mail", Imap("delete", P("id", "0"))),
            _ => Cmd("mail", Imap("read", P("output", "x"))),
        };
        var (result, _, _) = await Run(command);
        Assert.Contains(expected, result.Error!.Message);
    }

    /// <summary>
    /// Speaks just enough IMAP4rev1 for MailKit: login, one mailbox with the messages added to it,
    /// searching by UID/UNSEEN, fetching flags and bodies. Changes are acknowledged and recorded.
    /// </summary>
    private sealed class FakeImapServer : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
        private readonly List<(uint Uid, bool Seen, byte[] Raw)> _messages = [];
        private readonly CancellationTokenSource _stop = new();

        public FakeImapServer()
        {
            _listener.Start();
            _ = Task.Run(AcceptAsync);
        }

        public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

        public bool RejectLogin { get; set; }

        /// <summary>Every command line received, without its tag.</summary>
        public List<string> Commands { get; } = [];

        public void Add(uint uid, bool seen, MimeMessage message)
        {
            using var stream = new MemoryStream();
            message.WriteTo(stream);
            _messages.Add((uid, seen, stream.ToArray()));
        }

        public void Dispose()
        {
            _stop.Cancel();
            _listener.Stop();
        }

        private async Task AcceptAsync()
        {
            try
            {
                while (!_stop.IsCancellationRequested)
                {
                    var client = await _listener.AcceptTcpClientAsync(_stop.Token);
                    _ = Task.Run(() => ServeAsync(client));
                }
            }
            catch (Exception exception) when (exception is OperationCanceledException or SocketException or ObjectDisposedException)
            {
                // Stopped.
            }
        }

        private async Task ServeAsync(TcpClient client)
        {
            using var _ = client;
            var stream = client.GetStream();
            var reader = new StreamReader(stream, Encoding.Latin1);
            async Task SendAsync(string text) => await stream.WriteAsync(Encoding.Latin1.GetBytes(text + "\r\n"));

            await SendAsync("* OK IMAP4rev1 fake server ready");
            try
            {
                while (await reader.ReadLineAsync() is { } line)
                {
                    var space = line.IndexOf(' ');
                    if (space < 0) continue;
                    var tag = line[..space];
                    var command = line[(space + 1)..];
                    // Arguments sent as literals ({n} then the text on the next line) are joined in.
                    while (Regex.Match(command, @"\{(\d+)\+?\}$") is { Success: true } literal)
                    {
                        if (!literal.Value.Contains('+')) await SendAsync("+ go on");
                        command = command[..literal.Index] + await reader.ReadLineAsync();
                    }
                    lock (Commands) Commands.Add(command);
                    var upper = command.ToUpperInvariant();

                    if (upper.StartsWith("CAPABILITY", StringComparison.Ordinal)) await SendAsync("* CAPABILITY IMAP4rev1 UIDPLUS MOVE");
                    else if (upper.StartsWith("LOGIN", StringComparison.Ordinal) && RejectLogin)
                    {
                        await SendAsync($"{tag} NO [AUTHENTICATIONFAILED] Invalid credentials");
                        continue;
                    }
                    else if (upper.StartsWith("LIST", StringComparison.Ordinal))
                    {
                        var name = command.Split(' ', 3)[2].Trim('"');
                        await SendAsync(name.Length == 0 ? "* LIST (\\Noselect) \"/\" \"\"" : $"* LIST () \"/\" {name}");
                    }
                    else if (upper.StartsWith("SELECT", StringComparison.Ordinal) || upper.StartsWith("EXAMINE", StringComparison.Ordinal))
                    {
                        await SendAsync($"* {_messages.Count} EXISTS");
                        await SendAsync("* 0 RECENT");
                        await SendAsync("* FLAGS (\\Seen \\Deleted)");
                        await SendAsync("* OK [UIDVALIDITY 1] UIDs valid");
                        await SendAsync($"* OK [UIDNEXT {_messages.Count + 1}] Next UID");
                        await SendAsync($"{tag} OK [{(upper.StartsWith("SELECT", StringComparison.Ordinal) ? "READ-WRITE" : "READ-ONLY")}] done");
                        continue;
                    }
                    else if (upper.StartsWith("UID SEARCH", StringComparison.Ordinal))
                    {
                        var byUid = Regex.Match(upper, @"\bUID (\d+)$");
                        var found = _messages
                            .Where(message => byUid.Success ? message.Uid == uint.Parse(byUid.Groups[1].Value) : !upper.Contains("UNSEEN") || !message.Seen)
                            .Select(message => message.Uid);
                        await SendAsync("* SEARCH " + string.Join(' ', found));
                    }
                    else if (upper.StartsWith("UID FETCH", StringComparison.Ordinal))
                    {
                        var set = command.Split(' ')[2];
                        foreach (var (uid, seen, raw) in _messages.Where(message => InSet(message.Uid, set)))
                        {
                            if (upper.Contains("BODY.PEEK[]") || upper.Contains("BODY[]"))
                            {
                                await stream.WriteAsync(Encoding.Latin1.GetBytes($"* {uid} FETCH (UID {uid} BODY[] {{{raw.Length}}}\r\n"));
                                await stream.WriteAsync(raw);
                                await SendAsync(")");
                            }
                            else await SendAsync($"* {uid} FETCH (UID {uid} FLAGS ({(seen ? "\\Seen" : string.Empty)}))");
                        }
                    }
                    else if (upper.StartsWith("LOGOUT", StringComparison.Ordinal))
                    {
                        await SendAsync("* BYE");
                        await SendAsync($"{tag} OK done");
                        return;
                    }
                    await SendAsync($"{tag} OK done");
                }
            }
            catch (IOException)
            {
                // The client went away.
            }
        }

        private static bool InSet(uint uid, string set) => set.Split(',').Any(part =>
        {
            var range = part.Split(':');
            var first = uint.Parse(range[0]);
            var last = range.Length == 1 ? first : range[1] == "*" ? uint.MaxValue : uint.Parse(range[1]);
            return uid >= Math.Min(first, last) && uid <= Math.Max(first, last); // 2:1 is the same range as 1:2
        });
    }
}
