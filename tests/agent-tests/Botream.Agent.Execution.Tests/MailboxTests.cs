using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using MimeKit;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>The IMAP actions of <c>mail</c> against a small in-process IMAP server.</summary>
public sealed class MailboxTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "botream-mail-" + Guid.NewGuid().ToString("N"));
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

    /// <summary>A mailbox command for the fake server; <paramref name="more"/> adds params or replaces these.</summary>
    private (string, string)[] Imap(string action, params (string Name, string Value)[] more) =>
        new (string Name, string Value)[] { P("action", action), P("server", "127.0.0.1"), P("port", _server.Port.ToString()), P("ssl", "false"), P("credential", "$box$") }
            .Where(param => !more.Any(other => other.Name == param.Name))
            .Concat(more)
            .Select(param => (param.Name, param.Value))
            .ToArray();

    private Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunWith(null, commands);

    private static Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> RunWith(ICredentialProvider? vault, params CommandNode[] commands) =>
        RunAsync(
            [Cmd("set", P("name", "box"), P("type", "record"), P("value", """{"Username": "robot", "Password": "s3cret"}""")), .. commands],
            engine: CreateEngine(new MailExecutor(vault)));

    /// <summary>A vault with one mail account, as the server would hand it out.</summary>
    internal sealed class FakeVault : ICredentialProvider
    {
        public List<(string Vault, string Credential)> Requests { get; } = [];

        public Task<CredentialSecret> GetAsync(string vault, string credential, CancellationToken cancellationToken)
        {
            Requests.Add((vault, credential));
            return vault == "Mail" && credential == "Robot box"
                ? Task.FromResult(new CredentialSecret("robot", "s3cret-from-vault"))
                : throw new InvalidOperationException($"Credential '{credential}' not found in vault '{vault}'");
        }
    }

    private static List<string> Logins(FakeImapServer server) =>
        server.Commands.Where(command => command.StartsWith("LOGIN", StringComparison.OrdinalIgnoreCase)).Select(command => command.Replace("\"", string.Empty)).ToList();

    [Fact]
    public async Task Signs_in_with_a_credential_named_in_a_vault()
    {
        var vault = new FakeVault();
        var (result, context, log) = await RunWith(vault, Cmd("mail", Imap("count", P("vault", "Mail"), P("credential", "Robot box"), P("output", "n"))));

        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Equal([("Mail", "Robot box")], vault.Requests);
        Assert.Equal(["LOGIN robot s3cret-from-vault"], Logins(_server));
        Assert.Equal(1m, context.GetVariable("n"));
        Assert.All(log.Messages(), message => Assert.DoesNotContain("s3cret-from-vault", message));

        var (noVault, _, _) = await RunWith(vault, Cmd("mail", Imap("count", P("credential", "Robot box"), P("output", "n"))));
        Assert.Contains("--credential must be a credential variable ($cred$) or, with --vault, the name", noVault.Error!.Message);
        var (unknown, _, _) = await RunWith(vault, Cmd("mail", Imap("count", P("vault", "Mail"), P("credential", "Other"), P("output", "n"))));
        Assert.Contains("Credential 'Other' not found in vault 'Mail'", unknown.Error!.Message);
        var (offline, _, _) = await RunWith(null, Cmd("mail", Imap("count", P("vault", "Mail"), P("credential", "Robot box"), P("output", "n"))));
        Assert.Contains("need a connection to the Botream server", offline.Error!.Message);
    }

    [Fact]
    public async Task Signs_in_with_a_typed_in_user_name_and_password()
    {
        (string, string)[] Typed(params (string Name, string Value)[] login) =>
            Imap("count", [P("output", "n"), .. login]).Where(param => param.Item1 != "credential").ToArray();

        var vault = new FakeVault();
        var (result, context, log) = await RunWith(vault, Cmd("mail", Typed(P("username", "robot"), P("password", "typed-s3cret"))));
        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Empty(vault.Requests);
        Assert.Equal(["LOGIN robot typed-s3cret"], Logins(_server));
        Assert.Equal(1m, context.GetVariable("n"));
        Assert.All(log.Messages(), message => Assert.DoesNotContain("typed-s3cret", message));

        // A refused password is not shown in the error.
        _server.RejectLogin = true;
        var (refused, _, _) = await Run(Cmd("mail", Typed(P("username", "robot"), P("password", "typed-s3cret"))));
        Assert.Contains("did not accept the user name or password of 'robot'", refused.Error!.Message);
        Assert.DoesNotContain("typed-s3cret", refused.Error.Message);
        _server.RejectLogin = false;

        var (both, _, _) = await Run(Cmd("mail", Imap("count", P("username", "robot"), P("password", "x"), P("output", "n"))));
        Assert.Contains("Use either --credential or --username and --password", both.Error!.Message);
        var (passwordOnly, _, _) = await Run(Cmd("mail", Typed(P("password", "x"))));
        Assert.Contains("--password needs --username", passwordOnly.Error!.Message);
        var (none, _, _) = await Run(Cmd("mail", Typed()));
        Assert.Contains("--username and --password", none.Error!.Message);
    }

    [Fact]
    public async Task Read_and_count_filter_by_recipient_text_date_and_attachments()
    {
        var (result, context, log) = await Run(
            Cmd("mail", Imap("read", P("unread", "false"), P("to", "robot"), P("body", "attached"), P("before", "2099-01-01"), P("output", "filtered"))),
            Cmd("mail", Imap("read", P("unread", "false"), P("hasattachments", "true"), P("output", "with"))),
            Cmd("mail", Imap("count", P("unread", "false"), P("hasattachments", "false"), P("output", "without"))),
            Cmd("mail", Imap("count", P("output", "unread"))),
            Cmd("mail", Imap("folders", P("output", "folders"))));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()) + "\n" + string.Join("\n", _server.Commands));
        var search = _server.Commands.First(command => command.StartsWith("UID SEARCH", StringComparison.Ordinal) && command.Contains("BODY", StringComparison.Ordinal));
        Assert.Matches("TO robot", search);
        Assert.Matches("BODY attached", search);
        Assert.Matches("BEFORE 1-Jan-2099", search);
        var with = ((List<object?>)context.GetVariable("with")!).Cast<Dictionary<string, object?>>().ToList();
        Assert.Equal([2m], with.Select(message => message["Id"]));
        Assert.Equal(1m, context.GetVariable("without"));
        Assert.Equal(1m, context.GetVariable("unread"));
        Assert.Equal(["INBOX", "Archive/2024", "Processed"], (List<object?>)context.GetVariable("folders")!);
        Assert.DoesNotContain(_server.Commands, command => command.Contains("STORE", StringComparison.Ordinal)); // counting changes nothing
    }

    [Fact]
    public async Task Auto_security_never_sends_a_password_over_an_unencrypted_connection()
    {
        // The fake server offers no STARTTLS; --security wins over the older --ssl:false.
        var (refused, _, _) = await Run(Cmd("mail", Imap("count", P("security", "auto"), P("output", "n"))));
        Assert.Contains("is not encrypted", refused.Error!.Message);
        Assert.Empty(Logins(_server));

        var (allowed, _, _) = await Run(Cmd("mail", Imap("count", P("security", "none"), P("output", "n"))));
        Assert.True(allowed.Error is null, allowed.Error?.Message);
        Assert.Single(Logins(_server));
    }

    [Fact]
    public async Task A_refused_password_is_not_tried_again_by_retry()
    {
        _server.RejectLogin = true;
        var (result, _, _) = await Run(Cmd("mail", Imap("read", P("retry", "2"), P("retryinterval", "0"), P("output", "x"))));

        Assert.Contains("did not accept the user name or password of 'robot'", result.Error!.Message);
        Assert.Contains("app password", result.Error.Message);
        Assert.DoesNotContain("s3cret", result.Error.Message);
        Assert.Single(Logins(_server));
    }

    [Fact]
    public async Task Authtype_none_is_only_for_sending()
    {
        var (result, _, _) = await Run(Cmd("mail", Imap("read", P("authtype", "none"), P("output", "x"))));
        Assert.Contains("--authtype:none is only for sending", result.Error!.Message);
    }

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
                        if (name is "*" or "%")
                        {
                            await SendAsync("* LIST (\\HasNoChildren) \"/\" INBOX");
                            await SendAsync("* LIST (\\HasNoChildren) \"/\" Processed");
                            await SendAsync("* LIST (\\Noselect \\HasChildren) \"/\" Archive");
                            await SendAsync("* LIST (\\HasNoChildren) \"/\" Archive/2024");
                        }
                        else await SendAsync(name.Length == 0 ? "* LIST (\\Noselect) \"/\" \"\"" : $"* LIST () \"/\" {name}");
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
                            if (upper.Contains("BODYSTRUCTURE"))
                            {
                                await SendAsync($"* {uid} FETCH (UID {uid} BODYSTRUCTURE {BodyStructure(raw)})");
                            }
                            else if (upper.Contains("BODY.PEEK[]") || upper.Contains("BODY[]"))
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

        /// <summary>A plain text body, or text plus one attachment per attached file (enough for MailKit's attachment list).</summary>
        private static string BodyStructure(byte[] raw)
        {
            const string text = "(\"TEXT\" \"PLAIN\" (\"CHARSET\" \"utf-8\") NIL NIL \"7BIT\" 12 1 NIL NIL NIL NIL)";
            var attachments = MimeMessage.Load(new MemoryStream(raw)).Attachments.OfType<MimePart>().ToList();
            if (attachments.Count == 0) return text;
            var parts = attachments.Select(part =>
                $"(\"APPLICATION\" \"OCTET-STREAM\" (\"NAME\" \"{part.FileName}\") NIL NIL \"BASE64\" 12 NIL (\"ATTACHMENT\" (\"FILENAME\" \"{part.FileName}\")) NIL NIL)");
            return $"({text}{string.Concat(parts)} \"MIXED\" (\"BOUNDARY\" \"b\") NIL NIL NIL)";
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
