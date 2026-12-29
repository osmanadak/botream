using System.Net;
using System.Net.Sockets;
using System.Text;
using MailKit.Security;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary><c>mail --action:send</c> against a small in-process SMTP server: sign-in, headers, and errors that say what to check.</summary>
public sealed class MailSendTests : IDisposable
{
    private readonly FakeSmtpServer _smtp = new();

    public void Dispose() => _smtp.Dispose();

    /// <summary>A working send command; <paramref name="more"/> adds params or replaces these.</summary>
    private (string, string)[] Send(params (string Name, string Value)[] more) =>
        new (string Name, string Value)[]
        {
            P("action", "send"), P("smtp", "127.0.0.1"), P("port", _smtp.Port.ToString()), P("security", "none"),
            P("from", "bot@example.com"), P("to", "a@example.com"), P("subject", "Report"), P("body", "Done"),
        }
        .Where(param => !more.Any(other => other.Name == param.Name))
        .Concat(more)
        .Select(param => (param.Name, param.Value))
        .ToArray();

    private static Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunAsync(commands, engine: CreateEngine(new MailExecutor(new MailboxTests.FakeVault())));

    [Fact]
    public async Task Signs_in_with_a_vault_credential_and_sets_reply_to_and_priority()
    {
        var (result, _, log) = await Run(Cmd("mail", Send(
            P("vault", "Mail"), P("credential", "Robot box"), P("replyto", "help@example.com"), P("priority", "high"), P("cc", "c@example.com; d@example.com"))));

        Assert.True(result.Error is null, result.Error?.Message);
        var session = Assert.Single(_smtp.Sessions);
        Assert.Equal("\0robot\0s3cret-from-vault", session.Login);
        Assert.Equal(3, session.Recipients.Count);
        Assert.Contains("Reply-To: help@example.com", session.Data);
        Assert.Contains("Importance: high", session.Data);
        Assert.Contains("X-Priority: 2", session.Data);
        Assert.Contains("QUIT", session.Commands);
        Assert.All(log.Messages(), message => Assert.DoesNotContain("s3cret-from-vault", message));
    }

    [Fact]
    public async Task Signs_in_with_a_typed_in_user_name_and_password()
    {
        var (result, _, log) = await Run(Cmd("mail", Send(P("username", "robot@example.com"), P("password", "typed-s3cret"))));

        Assert.True(result.Error is null, result.Error?.Message);
        Assert.Equal("\0robot@example.com\0typed-s3cret", Assert.Single(_smtp.Sessions).Login);
        Assert.All(log.Messages(), message => Assert.DoesNotContain("typed-s3cret", message));
    }

    [Fact]
    public async Task Sends_without_signing_in_when_asked_or_when_no_credential_is_given()
    {
        var (none, _, _) = await Run(Cmd("mail", Send(P("vault", "Mail"), P("credential", "Robot box"), P("authtype", "none"))));
        var (omitted, _, _) = await Run(Cmd("mail", Send()));
        var (missing, _, _) = await Run(Cmd("mail", Send(P("authtype", "password"))));

        Assert.True(none.Error is null, none.Error?.Message);
        Assert.True(omitted.Error is null, omitted.Error?.Message);
        Assert.Equal(2, _smtp.Sessions.Count);
        Assert.All(_smtp.Sessions, session => Assert.Null(session.Login));
        Assert.Contains("Choose the mail account: --vault and --credential", missing.Error!.Message);
    }

    [Fact]
    public async Task Introduces_itself_with_a_name_mail_servers_accept()
    {
        var (result, _, _) = await Run(Cmd("mail", Send()));

        Assert.True(result.Error is null, result.Error?.Message);
        var ehlo = Assert.Single(_smtp.Sessions).Ehlo;
        // A domain name or an address literal, never the bare computer name (DESKTOP-ABC123).
        Assert.Matches(@"^EHLO (\[[0-9.]+\]|\S+\.\S+)$", ehlo ?? string.Empty);
    }

    private sealed class FakeServerMail(string? refuse = null) : IServerMail
    {
        public List<ServerMailMessage> Sent { get; } = [];

        public Task<string> SendAsync(ServerMailMessage message, TimeSpan timeout, CancellationToken cancellationToken)
        {
            if (refuse is not null) throw new InvalidOperationException(refuse);
            Sent.Add(message);
            return Task.FromResult("mail.example.com");
        }
    }

    [Fact]
    public async Task Without_smtp_the_message_goes_out_with_the_server_mail_settings()
    {
        var folder = Directory.CreateTempSubdirectory("botream-mail").FullName;
        try
        {
            var file = Path.Combine(folder, "report.txt");
            await File.WriteAllTextAsync(file, "numbers");
            var server = new FakeServerMail();
            var (result, _, log) = await RunAsync(
                [Cmd("mail", P("action", "send"), P("to", "a@example.com; Boss <b@example.com>"), P("subject", "Report"), P("body", "<b>Done</b>"), P("bodytype", "html"), P("attachment", file))],
                engine: CreateEngine(new MailExecutor(null, server)));

            Assert.True(result.Error is null, result.Error?.Message);
            var sent = Assert.Single(server.Sent);
            Assert.Null(sent.From);
            Assert.Equal(["a@example.com", "\"Boss\" <b@example.com>"], sent.To);
            Assert.True(sent.Html);
            Assert.Equal("<b>Done</b>", sent.Body);
            var attachment = Assert.Single(sent.Attachments);
            Assert.Equal("report.txt", attachment.Name);
            Assert.Equal("numbers", Encoding.UTF8.GetString(attachment.Data));
            Assert.Contains(log.Messages(), message => message.Contains("through mail.example.com (the mail settings of the Botream server)"));
            Assert.Empty(_smtp.Sessions);

            var (refused, _, _) = await RunAsync(
                [Cmd("mail", P("action", "send"), P("to", "a@example.com"), P("subject", "x"), P("body", "y"))],
                engine: CreateEngine(new MailExecutor(null, new FakeServerMail("Mail is not set up on the Botream server"))));
            Assert.Equal("Mail is not set up on the Botream server", refused.Error?.Message);
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    [Fact]
    public async Task A_rejected_recipient_is_named_and_not_retried()
    {
        _smtp.RejectRecipient = "nobody@example.com";
        var (result, _, _) = await Run(Cmd("mail", Send(P("to", "nobody@example.com"), P("retry", "2"), P("retryinterval", "0"))));

        Assert.Contains("did not accept the recipient nobody@example.com", result.Error!.Message);
        Assert.Contains("User unknown", result.Error.Message);
        Assert.Contains("SMTP 550", result.Error.Message);
        Assert.Single(_smtp.Sessions);
    }

    [Fact]
    public async Task A_message_the_server_may_have_taken_is_not_sent_twice_by_retry()
    {
        _smtp.DropAfterData = true;
        var (result, _, _) = await Run(Cmd("mail", Send(P("retry", "3"), P("retryinterval", "0"))));

        Assert.Contains("may have been sent anyway", result.Error!.Message);
        Assert.Single(_smtp.Sessions, session => session.Data.Length > 0);
    }

    [Fact]
    public async Task A_refused_password_explains_app_passwords_without_showing_the_password()
    {
        _smtp.RejectLogin = true;
        var (result, _, _) = await Run(Cmd("mail", Send(P("vault", "Mail"), P("credential", "Robot box"), P("retry", "2"), P("retryinterval", "0"))));

        Assert.Contains("did not accept the user name or password of 'robot'", result.Error!.Message);
        Assert.Contains("app password", result.Error.Message);
        Assert.Contains("--authtype:oauth2", result.Error.Message);
        Assert.DoesNotContain("s3cret", result.Error.Message);
        Assert.Single(_smtp.Sessions);
    }

    [Fact]
    public async Task Connection_problems_say_what_to_check()
    {
        var closed = new TcpListener(IPAddress.Loopback, 0);
        closed.Start();
        var closedPort = ((IPEndPoint)closed.LocalEndpoint).Port;
        closed.Stop();
        var (refused, _, _) = await Run(Cmd("mail", Send(P("port", closedPort.ToString()))));
        Assert.Contains($"Cannot connect to 127.0.0.1:{closedPort}: nothing answers on that port", refused.Error!.Message);

        // A server that accepts the connection and then says nothing.
        var silent = new TcpListener(IPAddress.Loopback, 0);
        silent.Start();
        try
        {
            var silentPort = ((IPEndPoint)silent.LocalEndpoint).Port;
            var (timedOut, _, _) = await Run(Cmd("mail", Send(P("port", silentPort.ToString()), P("timeout", "1"))));
            Assert.Contains("did not answer within 1 s (--timeout)", timedOut.Error!.Message);
        }
        finally
        {
            silent.Stop();
        }

        var (badAddress, _, _) = await Run(Cmd("mail", Send(P("from", "not an address"))));
        Assert.Contains("Invalid email address in --from", badAddress.Error!.Message);
        var (badSecurity, _, _) = await Run(Cmd("mail", Send(P("security", "tls13"))));
        Assert.Contains("Unknown --security 'tls13'", badSecurity.Error!.Message);
    }

    [Theory]
    [InlineData(null, null, 587, SecureSocketOptions.Auto)]
    [InlineData(null, null, 465, SecureSocketOptions.Auto)]
    [InlineData("ssl", null, 465, SecureSocketOptions.SslOnConnect)]
    [InlineData("starttls", null, 587, SecureSocketOptions.StartTls)]
    [InlineData("none", "true", 587, SecureSocketOptions.None)] // --security wins over --ssl
    [InlineData("auto", "false", 25, SecureSocketOptions.Auto)]
    [InlineData(null, "false", 587, SecureSocketOptions.None)] // the older form keeps its meaning
    [InlineData(null, "true", 465, SecureSocketOptions.SslOnConnect)]
    [InlineData(null, "true", 587, SecureSocketOptions.StartTls)]
    public void Security_follows_security_then_the_older_ssl(string? security, string? ssl, int port, SecureSocketOptions expected)
    {
        var parameters = new List<(string, string)> { P("action", "send") };
        if (security is not null) parameters.Add(P("security", security));
        if (ssl is not null) parameters.Add(P("ssl", ssl));
        var command = Cmd("mail", [.. parameters]);
        var context = new Context.TaskExecutionContext(new CollectingSink());
        Assert.Equal(expected, MailConnection.SecurityOf(command, context, port, tlsPort: 465));
    }

    /// <summary>
    /// Speaks enough SMTP for MailKit: EHLO with AUTH PLAIN, MAIL, RCPT (one address can be refused),
    /// DATA (or a connection that drops right after the message), QUIT. Every connection is recorded.
    /// </summary>
    private sealed class FakeSmtpServer : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
        private readonly CancellationTokenSource _stop = new();

        public FakeSmtpServer()
        {
            _listener.Start();
            _ = Task.Run(AcceptAsync);
        }

        public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

        public string? RejectRecipient { get; set; }

        public bool RejectLogin { get; set; }

        public bool DropAfterData { get; set; }

        public List<Session> Sessions { get; } = [];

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
                    var session = new Session();
                    lock (Sessions) Sessions.Add(session);
                    await ServeAsync(client, session); // one at a time, like a retry would come
                }
            }
            catch (Exception exception) when (exception is OperationCanceledException or SocketException or ObjectDisposedException)
            {
                // Stopped.
            }
        }

        private async Task ServeAsync(TcpClient client, Session session)
        {
            using var _ = client;
            var stream = client.GetStream();
            var reader = new StreamReader(stream, Encoding.ASCII);
            var writer = new StreamWriter(stream, Encoding.ASCII) { NewLine = "\r\n", AutoFlush = true };
            try
            {
                await writer.WriteLineAsync("220 fake ESMTP");
                while (await reader.ReadLineAsync() is { } line)
                {
                    session.Commands.Add(line.Split(' ')[0].ToUpperInvariant());
                    if (line.StartsWith("EHLO", StringComparison.OrdinalIgnoreCase)) session.Ehlo = line;
                    var verb = line.Split(' ')[0].ToUpperInvariant();
                    switch (verb)
                    {
                        case "EHLO":
                            await writer.WriteLineAsync("250-fake");
                            await writer.WriteLineAsync("250 AUTH PLAIN");
                            break;
                        case "AUTH":
                        {
                            var parts = line.Split(' ');
                            string encoded;
                            if (parts.Length > 2) encoded = parts[2];
                            else
                            {
                                await writer.WriteLineAsync("334 ");
                                encoded = await reader.ReadLineAsync() ?? string.Empty;
                            }
                            session.Login = Encoding.UTF8.GetString(Convert.FromBase64String(encoded));
                            await writer.WriteLineAsync(RejectLogin ? "535 5.7.8 Username and Password not accepted" : "235 2.7.0 Accepted");
                            break;
                        }
                        case "RCPT":
                            if (RejectRecipient is not null && line.Contains(RejectRecipient, StringComparison.OrdinalIgnoreCase))
                            {
                                await writer.WriteLineAsync("550 5.1.1 User unknown");
                            }
                            else
                            {
                                session.Recipients.Add(line);
                                await writer.WriteLineAsync("250 OK");
                            }
                            break;
                        case "DATA":
                        {
                            await writer.WriteLineAsync("354 End with <CRLF>.<CRLF>");
                            var data = new StringBuilder();
                            for (var body = await reader.ReadLineAsync(); body is not null && body != "."; body = await reader.ReadLineAsync()) data.AppendLine(body);
                            session.Data = data.ToString();
                            if (DropAfterData) return; // the message arrived, the answer never does
                            await writer.WriteLineAsync("250 Queued");
                            break;
                        }
                        case "QUIT":
                            await writer.WriteLineAsync("221 Bye");
                            return;
                        default:
                            await writer.WriteLineAsync("250 OK");
                            break;
                    }
                }
            }
            catch (IOException)
            {
                // The client went away.
            }
        }
    }

    /// <summary>One SMTP connection: the verbs, the decoded AUTH PLAIN answer, the recipients and the message.</summary>
    private sealed class Session
    {
        public List<string> Commands { get; } = [];
        public string? Ehlo { get; set; }

        public string? Login { get; set; }

        public List<string> Recipients { get; } = [];

        public string Data { get; set; } = string.Empty;
    }
}
