using System.Net.Sockets;
using MailKit;
using MailKit.Net.Imap;
using MailKit.Net.Smtp;
using MailKit.Security;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Commands;

/// <summary>How a mail command signs in to the server (<c>--authtype</c>).</summary>
internal enum MailAuthType
{
    /// <summary>No sign-in (an SMTP relay that takes mail from the network).</summary>
    None,

    /// <summary>User name and password of the credential.</summary>
    Password,

    /// <summary>Microsoft 365 app registration (see <see cref="MailOAuth"/>).</summary>
    OAuth2,
}

/// <summary>
/// What SMTP (<c>mail --action:send</c>) and IMAP (the mailbox actions) share: the connection
/// settings (<c>--security</c> or the older <c>--ssl</c>, <c>--timeout</c>, <c>--ignoresslerrors</c>),
/// the sign-in (<c>--authtype</c> with <c>--vault</c> + <c>--credential</c>) and errors that tell the
/// user what to check. Passwords never appear in messages or logs.
/// </summary>
internal sealed class MailConnection
{
    /// <summary>Seconds to wait for the server when <c>--timeout</c> is not set.</summary>
    public const int DefaultTimeoutSeconds = 60;

    private readonly MailAuthType _authType;
    private readonly CredentialSecret? _secret;
    private readonly SaslMechanismOAuth2? _oauth;

    private MailConnection(string server, int port, SecureSocketOptions security, int timeoutSeconds, bool ignoreCertificate, MailAuthType authType, CredentialSecret? secret, SaslMechanismOAuth2? oauth)
    {
        Server = server;
        Port = port;
        Security = security;
        TimeoutSeconds = timeoutSeconds;
        IgnoreCertificate = ignoreCertificate;
        _authType = authType;
        _secret = secret;
        _oauth = oauth;
    }

    /// <summary>Server name as given.</summary>
    public string Server { get; }

    /// <summary>TCP port.</summary>
    public int Port { get; }

    /// <summary>How the connection is secured.</summary>
    public SecureSocketOptions Security { get; }

    /// <summary>Seconds to wait for each answer of the server.</summary>
    public int TimeoutSeconds { get; }

    /// <summary>Any server certificate is accepted (<c>--ignoresslerrors:true</c>).</summary>
    public bool IgnoreCertificate { get; }

    /// <summary>The user name signed in with (for messages; never the password).</summary>
    public string? Username => _authType == MailAuthType.Password ? _secret?.Username : null;

    /// <summary>
    /// Reads the connection and sign-in settings of a mail command and prepares the sign-in (a vault
    /// credential is read, an OAuth token fetched) before anything is sent to the mail server.
    /// </summary>
    /// <param name="command">The mail command.</param>
    /// <param name="context">The running task.</param>
    /// <param name="credentials">Reads vault credentials through the server (null: not connected).</param>
    /// <param name="serverParam"><c>smtp</c> or <c>server</c>.</param>
    /// <param name="defaultPort">Port when <c>--port</c> is not set.</param>
    /// <param name="tlsPort">The port with TLS from the start (465 SMTP, 993 IMAP), for the older <c>--ssl:true</c>.</param>
    /// <param name="authWhenOmitted">Sign-in when <c>--authtype</c> is not set.</param>
    /// <param name="allowNoSignIn">Whether <c>--authtype:none</c> is allowed (sending only).</param>
    /// <param name="oauthMailbox">The mailbox an OAuth sign-in is for when <c>--mailbox</c> is not set.</param>
    /// <param name="cancellationToken">Stops the run.</param>
    public static async Task<MailConnection> FromCommandAsync(
        CommandNode command,
        TaskExecutionContext context,
        ICredentialProvider? credentials,
        string serverParam,
        int? defaultPort,
        int tlsPort,
        Func<CredentialSecret?, MailAuthType> authWhenOmitted,
        bool allowNoSignIn,
        string? oauthMailbox,
        CancellationToken cancellationToken)
    {
        var server = command.Text(context, serverParam).Trim();
        if (server.Length == 0) throw new DslRuntimeException($"--{serverParam} is empty: enter the mail server, e.g. {(tlsPort == 465 ? "smtp.gmail.com" : "imap.gmail.com")}");
        var portNumber = command.Number(context, "port", defaultPort);
        if (portNumber < 1 || portNumber > 65535 || portNumber != decimal.Truncate(portNumber)) throw new DslRuntimeException($"--port must be a port number (1-65535), got {portNumber}");
        var port = (int)portNumber;
        var security = SecurityOf(command, context, port, tlsPort);
        var timeout = command.Number(context, "timeout", DefaultTimeoutSeconds);
        if (timeout <= 0 || timeout > 3600) throw new DslRuntimeException($"--timeout must be between 1 and 3600 seconds, got {timeout}");
        var ignoreCertificate = command.Bool(context, "ignoresslerrors", false);

        // The type is read first: an unknown --authtype fails before a vault is asked.
        var explicitType = AuthTypeOf(command, context, allowNoSignIn);
        var secret = explicitType == MailAuthType.None ? null : await AccountOf(command, context, credentials, cancellationToken);
        var authType = explicitType ?? authWhenOmitted(secret);
        if (authType != MailAuthType.None && secret is null)
        {
            throw new DslRuntimeException(
                $"Choose the mail account: --vault and --credential (a credential on the Vaults page with the user name and password), or --username and --password{(allowNoSignIn ? ", or --authtype:none for a server that takes mail without signing in" : string.Empty)}");
        }
        SaslMechanismOAuth2? oauth = null;
        if (authType == MailAuthType.OAuth2)
        {
            var mailbox = command.Param("mailbox") is null ? oauthMailbox ?? string.Empty : command.Text(context, "mailbox").Trim();
            oauth = await MailOAuth.SignInAsync(command, context, secret!, mailbox, cancellationToken);
        }
        return new MailConnection(server, port, security, (int)timeout, ignoreCertificate, authType, secret, oauth);
    }

    /// <summary>
    /// The mail account: typed in (<c>--username</c> + <c>--password</c>) or from a vault credential
    /// (<c>--vault</c> + <c>--credential</c>, or a credential variable); null when neither is given.
    /// A typed-in password is masked like a vault one wherever it could show up.
    /// </summary>
    internal static async Task<CredentialSecret?> AccountOf(CommandNode command, TaskExecutionContext context, ICredentialProvider? credentials, CancellationToken cancellationToken)
    {
        if (command.Param("username") is null)
        {
            if (command.Param("password") is not null) throw new DslRuntimeException("--password needs --username: the user name of the mail account");
            return await Credentials.FromCommandAsync(command, context, credentials, cancellationToken);
        }
        if (command.Param("credential") is not null) throw new DslRuntimeException("Use either --credential or --username and --password for the mail account, not both");
        var username = command.Text(context, "username").Trim();
        if (username.Length == 0) throw new DslRuntimeException("--username is empty: enter the user name of the mail account (usually its address)");
        var password = command.Param("password") is null ? string.Empty : command.Text(context, "password");
        if (password.Length > 0) context.Secrets.Add(password);
        return new CredentialSecret(username, password);
    }

    /// <summary>
    /// <c>--security</c>: auto (TLS on 465/993, STARTTLS when offered elsewhere), ssl, starttls or none.
    /// Without it the older <c>--ssl</c> works as before (false: none; true: TLS on the TLS port,
    /// STARTTLS required elsewhere); with neither, auto.
    /// </summary>
    internal static SecureSocketOptions SecurityOf(CommandNode command, TaskExecutionContext context, int port, int tlsPort)
    {
        if (command.Param("security") is not null)
        {
            var mode = command.Text(context, "security").Trim().ToLowerInvariant();
            return mode switch
            {
                "" or "auto" => SecureSocketOptions.Auto,
                "ssl" or "tls" => SecureSocketOptions.SslOnConnect,
                "starttls" => SecureSocketOptions.StartTls,
                "none" => SecureSocketOptions.None,
                _ => throw new DslRuntimeException($"Unknown --security '{mode}'. Use auto, ssl, starttls or none"),
            };
        }
        if (command.Param("ssl") is not null)
        {
            if (!command.Bool(context, "ssl", true)) return SecureSocketOptions.None;
            return port == tlsPort ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls;
        }
        return SecureSocketOptions.Auto;
    }

    /// <summary><c>--authtype</c>, or null when it is not set.</summary>
    private static MailAuthType? AuthTypeOf(CommandNode command, TaskExecutionContext context, bool allowNoSignIn)
    {
        if (command.Param("authtype") is null) return null;
        var type = command.Text(context, "authtype").Trim().ToLowerInvariant();
        return type switch
        {
            "" => null,
            "password" or "basic" => MailAuthType.Password,
            "oauth2" => MailAuthType.OAuth2,
            "none" when allowNoSignIn => MailAuthType.None,
            "none" => throw new DslRuntimeException("--authtype:none is only for sending: a mailbox is always signed in to"),
            _ => throw new DslRuntimeException($"Unknown --authtype '{type}'. Use password or oauth2{(allowNoSignIn ? " or none" : string.Empty)}"),
        };
    }

    /// <summary>
    /// The name this machine introduces itself with to an SMTP server: its DNS name when it has a
    /// domain, otherwise the address literal of the local address towards the server ([10.0.0.5]).
    /// </summary>
    internal static string HeloName(string server, int port)
    {
        try
        {
            var name = System.Net.Dns.GetHostEntry(string.Empty).HostName;
            if (name.Contains('.')) return name.ToLowerInvariant();
        }
        catch (System.Net.Sockets.SocketException)
        {
            // Fall through to the address.
        }
        try
        {
            // No packet is sent: connecting a UDP socket only picks the local address of the route.
            using var socket = new System.Net.Sockets.Socket(System.Net.Sockets.AddressFamily.InterNetwork, System.Net.Sockets.SocketType.Dgram, System.Net.Sockets.ProtocolType.Udp);
            socket.Connect(server, port);
            if (socket.LocalEndPoint is System.Net.IPEndPoint local) return $"[{local.Address}]";
        }
        catch (System.Net.Sockets.SocketException)
        {
            // The server name does not resolve: MailKit reports that when it connects.
        }
        return "[127.0.0.1]";
    }

    /// <summary>Connects and signs in. Problems come as <see cref="DslRuntimeException"/>s that say what to check.</summary>
    public async Task OpenAsync(MailService client, CancellationToken cancellationToken)
    {
        client.Timeout = TimeoutSeconds * 1000;
        if (IgnoreCertificate) client.ServerCertificateValidationCallback = (_, _, _, _) => true;
        // Mail servers often refuse a bare Windows computer name in EHLO ("Invalid HELO name").
        if (client is MailKit.Net.Smtp.SmtpClient smtp) smtp.LocalDomain = HeloName(Server, Port);
        try
        {
            await client.ConnectAsync(Server, Port, Security, cancellationToken);
            if (_authType == MailAuthType.None) return;
            // auto falls back to an unencrypted connection when the server offers no STARTTLS: the
            // password is then not sent. --security:none says that is acceptable.
            if (!client.IsSecure && Security != SecureSocketOptions.None)
            {
                throw new DslRuntimeException(
                    $"The connection to {Server}:{Port} is not encrypted (the server offers no STARTTLS), so the password is not sent. " +
                    "Use the server's TLS port (465 for SMTP, 993 for IMAP) or, on an internal network where that is acceptable, --security:none")
                {
                    Retryable = false,
                };
            }
            if (_oauth is not null) await MailOAuth.AuthenticateAsync(client, _oauth, cancellationToken);
            else await client.AuthenticateAsync(_secret!.Username, _secret.Password, cancellationToken);
        }
        catch (Exception exception) when (ShouldDescribe(exception, cancellationToken))
        {
            throw Describe(exception);
        }
    }

    /// <summary>Whether the exception is a raw mail/network error to put in words (not a cancellation or one already worded).</summary>
    public static bool ShouldDescribe(Exception exception, CancellationToken cancellationToken) =>
        exception is not DslRuntimeException && !(exception is OperationCanceledException && cancellationToken.IsCancellationRequested);

    /// <summary>Closes the connection politely; the work is done, so a problem here is not an error.</summary>
    public static async Task CloseAsync(MailService client)
    {
        if (!client.IsConnected) return;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            await client.DisconnectAsync(quit: true, timeout.Token);
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            // The socket is closed when the client is disposed.
        }
    }

    /// <summary>A MailKit or network error as a message that says what to check.</summary>
    public DslRuntimeException Describe(Exception exception)
    {
        var where = $"{Server}:{Port}";
        switch (exception)
        {
            case DslRuntimeException wordedAlready:
                return wordedAlready;
            case AuthenticationException:
                return new DslRuntimeException(
                    $"The mail server {Server} did not accept the user name or password{(string.IsNullOrEmpty(Username) ? string.Empty : $" of '{Username}'")} ({FirstLine(exception)}). " +
                    "Check the credential on the Vaults page. Gmail, Outlook.com and Yahoo accept only an app password (made in the account's security settings once 2-step verification is on); " +
                    "Microsoft 365 mailboxes where password sign-in is switched off need --authtype:oauth2",
                    exception)
                {
                    // The same password fails again, and repeated failures can lock the account.
                    Retryable = false,
                };
            case SslHandshakeException:
                return Chain(exception).Any(inner => inner.Message.Contains("certificate", StringComparison.OrdinalIgnoreCase))
                    ? new DslRuntimeException(
                        $"The certificate of the mail server {Server} is not trusted ({FirstLine(Chain(exception).Last())}). Check the server name; " +
                        "for an internal server with its own (self-signed) certificate set --ignoresslerrors:true",
                        exception)
                    : new DslRuntimeException(
                        $"The secure connection to {where} failed: the server does not use TLS the way --security asks. " +
                        "Use --security:ssl for port 465 / 993, --security:starttls (or auto) for 587 / 143, --security:none only for an unencrypted internal server",
                        exception);
            case SmtpCommandException smtp:
                return DescribeSmtp(smtp);
            case ImapCommandException imap:
                return new DslRuntimeException($"The mail server refused the request: {(string.IsNullOrWhiteSpace(imap.ResponseText) ? imap.Message : imap.ResponseText)}", exception);
            case NotSupportedException when exception.Message.Contains("STARTTLS", StringComparison.OrdinalIgnoreCase):
                return new DslRuntimeException(
                    $"The mail server {where} does not offer STARTTLS. Use its TLS port (465 / 993) with --security:ssl, or --security:none for an unencrypted internal server",
                    exception);
            case NotSupportedException when exception.Message.Contains("authentication", StringComparison.OrdinalIgnoreCase):
                return new DslRuntimeException(
                    $"The mail server {where} does not offer sign-in on this connection. Many servers allow it only over TLS (--security:auto, starttls or ssl); " +
                    "for a relay that takes mail without signing in use --authtype:none",
                    exception);
        }

        if (Chain(exception).OfType<SocketException>().FirstOrDefault() is { } socket)
        {
            return socket.SocketErrorCode switch
            {
                SocketError.HostNotFound or SocketError.NoData or SocketError.TryAgain => new DslRuntimeException(
                    $"The mail server '{Server}' was not found. Check the server name (and that the agent machine can resolve it)", exception),
                SocketError.ConnectionRefused => new DslRuntimeException(
                    $"Cannot connect to {where}: nothing answers on that port. Check the server and port (SMTP: 587, 465 or 25; IMAP: 993 or 143)", exception),
                SocketError.TimedOut => TimedOut(exception),
                SocketError.NetworkUnreachable or SocketError.HostUnreachable => new DslRuntimeException(
                    $"The mail server {where} cannot be reached from the agent machine. Check the network, proxy and firewall", exception),
                _ => new DslRuntimeException($"Cannot connect to {where}: {FirstLine(socket)}. Check the server, port and firewall", exception),
            };
        }
        if (Chain(exception).Any(inner => inner is TimeoutException) || exception is OperationCanceledException) return TimedOut(exception);
        if (exception is ProtocolException)
        {
            return new DslRuntimeException(
                $"The connection to {where} broke off or the server answered unexpectedly ({FirstLine(exception)}). Check the port and --security (port 465 / 993 needs ssl)",
                exception);
        }
        if (exception is IOException) return new DslRuntimeException($"The connection to the mail server {where} was lost: {FirstLine(exception)}", exception);
        return new DslRuntimeException($"Mail server {where}: {FirstLine(exception)}", exception);
    }

    private DslRuntimeException DescribeSmtp(SmtpCommandException smtp)
    {
        var code = (int)smtp.StatusCode;
        var answer = $"{FirstLine(smtp)} (SMTP {code})";
        var message = smtp.ErrorCode switch
        {
            SmtpErrorCode.RecipientNotAccepted => $"The mail server did not accept the recipient {smtp.Mailbox?.Address}: {answer}. Check the address",
            SmtpErrorCode.SenderNotAccepted =>
                $"The mail server did not accept the sender {smtp.Mailbox?.Address}: {answer}. The account may not send as this address: use its own address in --from",
            SmtpErrorCode.MessageNotAccepted when code == 552 || smtp.Message.Contains("size", StringComparison.OrdinalIgnoreCase) =>
                $"The message is too large for the mail server: {answer}. Send fewer or smaller attachments",
            SmtpErrorCode.MessageNotAccepted => $"The mail server did not accept the message: {answer}",
            _ => $"The mail server answered: {answer}",
        };
        // 4xx answers are passing (try again later); 5xx are final.
        return new DslRuntimeException(message, smtp) { Retryable = code is >= 400 and < 500 };
    }

    private DslRuntimeException TimedOut(Exception exception) => new(
        $"The mail server {Server}:{Port} did not answer within {TimeoutSeconds} s (--timeout). Check the server and port, and that a firewall lets the agent through",
        exception);

    private static IEnumerable<Exception> Chain(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException) yield return current;
    }

    private static string FirstLine(Exception exception) => exception.Message.Split('\n')[0].Trim().TrimEnd('.');
}
