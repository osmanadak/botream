using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using MailKit.Net.Smtp;
using MimeKit;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

internal static class Credentials
{
    /// <summary>
    /// A <c>--credential</c> value: a vault reference from <c>set --type:credential</c> (resolved
    /// through the provider) or any record with Username and Password.
    /// </summary>
    public static async Task<CredentialSecret> ResolveAsync(object? value, ICredentialProvider? provider, CancellationToken cancellationToken)
    {
        if (value is not IDictionary<string, object?> record) throw new DslRuntimeException("--credential must be a credential variable");
        string Field(string key) => record.TryGetValue(key, out var field) ? ValueConverter.ToText(field) : string.Empty;

        if (Field("Kind").Equals("credential", StringComparison.OrdinalIgnoreCase) && !record.ContainsKey("Password"))
        {
            if (provider is null) throw new CommandNotSupportedException("Vault credentials need a server connection, which this agent does not have");
            return await provider.GetAsync(Field("Vault"), Field("Credential"), cancellationToken);
        }
        return new CredentialSecret(Field("Username"), Field("Password"));
    }

    /// <summary>
    /// The <c>--credential</c> of a command that also takes <c>--vault</c>: a credential variable
    /// (as <see cref="ResolveAsync"/>), or the name of a credential in <c>--vault</c>, read through
    /// the server like <c>set --type:credential</c> (with the same vault access checks). Null when
    /// the command has no <c>--credential</c>. The password is registered as a secret, so it is
    /// masked wherever it could show up (logs, error messages).
    /// </summary>
    public static async Task<CredentialSecret?> FromCommandAsync(CommandNode command, TaskExecutionContext context, ICredentialProvider? provider, CancellationToken cancellationToken)
    {
        if (command.Param("credential") is null)
        {
            if (command.Param("vault") is not null) throw new DslRuntimeException("--vault needs --credential: the name of the credential in that vault");
            return null;
        }
        var value = command.Value(context, "credential");
        CredentialSecret secret;
        if (value is IDictionary<string, object?>)
        {
            secret = await ResolveAsync(value, provider, cancellationToken);
        }
        else
        {
            var name = ValueConverter.ToText(value).Trim();
            if (command.Param("vault") is null || name.Length == 0)
            {
                throw new DslRuntimeException("--credential must be a credential variable ($cred$) or, with --vault, the name of a credential in that vault (Vaults page)");
            }
            var vault = command.Text(context, "vault").Trim();
            if (vault.Length == 0) throw new DslRuntimeException("--vault is empty: choose the vault that holds the credential");
            if (provider is null) throw new CommandNotSupportedException("Vault credentials need a connection to the Botream server, which this agent does not have");
            secret = await provider.GetAsync(vault, name, cancellationToken);
            context.Log(ExecutionLogLevel.Debug, $"Credential '{name}' read from vault '{vault}'");
        }
        if (secret.Password.Length > 0) context.Secrets.Add(secret.Password);
        return secret;
    }

    public static IEnumerable<string> SplitList(string text) =>
        text.Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
}

/// <summary>
/// <c>mail --action:send</c> through SMTP and <c>read|count|folders|saveattachments|move|delete|markread</c>
/// on an IMAP mailbox (<see cref="Mailbox"/>), both with MailKit. The account comes from a vault
/// credential (<c>--vault</c> + <c>--credential</c> name, or a credential variable); see
/// <see cref="MailConnection"/> for the connection settings and error messages.
/// </summary>
public sealed class MailExecutor(ICredentialProvider? credentials = null, IServerMail? serverMail = null) : ICommandExecutor
{
    /// <summary>The TLS-from-the-start SMTP port (submissions).</summary>
    private const int SmtpTlsPort = 465;

    /// <inheritdoc />
    public string CommandType => "mail";

    /// <inheritdoc />
    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken) =>
        command.Required("action").ToLowerInvariant() switch
        {
            "send" => SendAsync(command, context, cancellationToken),
            "read" or "count" or "folders" or "saveattachments" or "move" or "delete" or "markread" => Mailbox.ExecuteAsync(command, context, credentials, cancellationToken),
            _ => throw new DslRuntimeException($"Unknown mail action '{command.Param("action")}'"),
        };

    private async Task SendAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (command.Param("smtp") is null)
        {
            await SendThroughServerAsync(command, context, cancellationToken);
            return;
        }
        var message = await BuildMessageAsync(command, context, cancellationToken);
        // Without --authtype it signs in when a credential is given, as it always did.
        var connection = await MailConnection.FromCommandAsync(
            command, context, credentials, "smtp", defaultPort: null, SmtpTlsPort,
            secret => secret is null ? MailAuthType.None : MailAuthType.Password,
            allowNoSignIn: true,
            // The mailbox sent from is the one the application signs in to, unless --mailbox says otherwise.
            oauthMailbox: message.From.Mailboxes.First().Address,
            cancellationToken);

        using var client = new SmtpClient();
        try
        {
            await connection.OpenAsync(client, cancellationToken);
            try
            {
                await client.SendAsync(message, cancellationToken);
            }
            catch (Exception exception) when (MailConnection.ShouldDescribe(exception, cancellationToken))
            {
                var problem = connection.Describe(exception);
                // A refusal from the server means the message was not taken. Anything else (the
                // connection dropped, no answer) may have come after the server took it: it is not
                // sent again by --retry, so nobody gets it twice.
                if (exception is SmtpCommandException) throw problem;
                throw new DslRuntimeException($"{problem.Message}. The message may have been sent anyway, so it is not sent again automatically", exception)
                {
                    Retryable = false,
                };
            }
        }
        finally
        {
            await MailConnection.CloseAsync(client);
        }
        var recipients = message.To.Count + message.Cc.Count + message.Bcc.Count;
        context.Log(ExecutionLogLevel.Info, $"Mail '{message.Subject}' sent to {recipients} recipient(s) through {connection.Server}");
    }

    /// <summary>
    /// Without --smtp: the message goes to the server, which sends it with its mail settings
    /// (Settings → Mail (SMTP)); --from is optional there (the settings' sender address).
    /// </summary>
    private async Task SendThroughServerAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (serverMail is null)
        {
            throw new CommandNotSupportedException("Sending without --smtp uses the mail settings of the Botream server, which this agent is not connected to: give --smtp, --port and --from");
        }
        var message = await BuildMessageAsync(command, context, cancellationToken, requireFrom: false);
        static List<string> Addresses(InternetAddressList list) => list.Mailboxes.Select(mailbox => mailbox.ToString()).ToList();
        var attachments = new List<ServerMailAttachment>();
        foreach (var part in message.Attachments.OfType<MimePart>())
        {
            using var data = new MemoryStream();
            await part.Content.DecodeToAsync(data, cancellationToken);
            attachments.Add(new ServerMailAttachment(part.FileName ?? "attachment", data.ToArray()));
        }
        var html = command.Text(context, "bodytype", "text").Equals("html", StringComparison.OrdinalIgnoreCase);
        var priority = command.Param("priority") is null ? "normal" : command.Text(context, "priority").Trim().ToLowerInvariant();
        var timeout = TimeSpan.FromSeconds(command.Param("timeout") is null ? 60 : Math.Max(5, (double)command.Number(context, "timeout")));
        string server;
        try
        {
            server = await serverMail.SendAsync(
                new ServerMailMessage(
                    message.From.Mailboxes.FirstOrDefault()?.ToString(),
                    Addresses(message.To), Addresses(message.Cc), Addresses(message.Bcc), Addresses(message.ReplyTo),
                    message.Subject, ValueConverter.ToText(command.Value(context, "body")), html, priority, attachments),
                timeout, cancellationToken);
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message, exception) { Retryable = false };
        }
        var recipients = message.To.Count + message.Cc.Count + message.Bcc.Count;
        context.Log(ExecutionLogLevel.Info, $"Mail '{message.Subject}' sent to {recipients} recipient(s) through {server} (the mail settings of the Botream server)");
    }

    /// <summary>The message from --from/--to/--cc/--bcc/--replyto/--subject/--body/--attachment/--priority.</summary>
    private static async Task<MimeMessage> BuildMessageAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken, bool requireFrom = true)
    {
        var message = new MimeMessage();
        var from = command.Param("from") is null ? string.Empty : command.Text(context, "from").Trim();
        if (from.Length > 0 || requireFrom)
        {
            if (!MailboxAddress.TryParse(from, out var sender) || string.IsNullOrEmpty(sender.Address))
            {
                throw new DslRuntimeException($"Invalid email address in --from: '{from}' (e.g. bot@company.com or \"Robot <bot@company.com>\")");
            }
            message.From.Add(sender);
        }
        AddAddresses(message.To, command, context, "to");
        AddAddresses(message.Cc, command, context, "cc");
        AddAddresses(message.Bcc, command, context, "bcc");
        AddAddresses(message.ReplyTo, command, context, "replyto");
        if (message.To.Count == 0) throw new DslRuntimeException("--to has no recipients");
        message.Subject = command.Text(context, "subject");
        SetPriority(message, command.Param("priority") is null ? "normal" : command.Text(context, "priority").Trim().ToLowerInvariant());

        var body = new BodyBuilder();
        var text = ValueConverter.ToText(command.Value(context, "body"));
        if (command.Text(context, "bodytype", "text").Equals("html", StringComparison.OrdinalIgnoreCase)) body.HtmlBody = text;
        else body.TextBody = text;
        if (command.Param("attachment") is not null)
        {
            foreach (var file in Credentials.SplitList(command.Text(context, "attachment")))
            {
                var path = Path.GetFullPath(file);
                if (!File.Exists(path)) throw new DslRuntimeException($"Attachment not found: {path}");
                await body.Attachments.AddAsync(path, cancellationToken);
            }
        }
        message.Body = body.ToMessageBody();
        return message;
    }

    /// <summary><c>--priority</c>: the headers Outlook, Thunderbird and webmail read (Importance, X-Priority, Priority).</summary>
    private static void SetPriority(MimeMessage message, string priority)
    {
        switch (priority)
        {
            case "" or "normal":
                return;
            case "high":
                message.Importance = MessageImportance.High;
                message.XPriority = XMessagePriority.High;
                message.Priority = MessagePriority.Urgent;
                return;
            case "low":
                message.Importance = MessageImportance.Low;
                message.XPriority = XMessagePriority.Low;
                message.Priority = MessagePriority.NonUrgent;
                return;
            default:
                throw new DslRuntimeException($"Unknown --priority '{priority}'. Use low, normal or high");
        }
    }

    private static void AddAddresses(InternetAddressList list, CommandNode command, TaskExecutionContext context, string name)
    {
        if (command.Param(name) is null) return;
        foreach (var address in Credentials.SplitList(command.Text(context, name)))
        {
            if (!MailboxAddress.TryParse(address, out var mailbox)) throw new DslRuntimeException($"Invalid email address in --{name}: {address}");
            list.Add(mailbox);
        }
    }
}

/// <summary>
/// <c>restapi --action:get|post|put|delete|patch|head|options</c>. The response record has
/// StatusCode, IsSuccess, Body, Json (parsed JSON body or null), Headers, ContentType and ElapsedMs.
/// Without <c>--output</c> a non-2xx status fails the command, so errors are never silent.
/// </summary>
public sealed class RestApiExecutor(ICredentialProvider? credentials = null) : ICommandExecutor
{
    public string CommandType => "restapi";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var method = new HttpMethod(command.Required("action").ToUpperInvariant());
        var url = command.Text(context, "url");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw new DslRuntimeException($"--url must be an absolute http(s) URL, got '{url}'");
        }
        uri = WithQuery(uri, command, context);

        using var handler = new SocketsHttpHandler { AllowAutoRedirect = command.Bool(context, "followredirects", true) };
        if (command.Bool(context, "ignoresslerrors", false))
        {
            handler.SslOptions.RemoteCertificateValidationCallback = (_, _, _, _) => true;
        }
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 30)) };
        using var request = new HttpRequestMessage(method, uri) { Content = await BuildContentAsync(command, context, cancellationToken) };
        ApplyHeaders(request, command, context);
        await ApplyAuthAsync(request, command, context, cancellationToken);

        // --saveto: the response body goes to a file (downloads) instead of into the record.
        var saveTo = command.Param("saveto") is null ? null : FileSystem.FullPath(command, context, "saveto");
        var stopwatch = Stopwatch.StartNew();
        HttpResponseMessage response;
        try
        {
            // A download is streamed to the file rather than held in memory.
            response = await client.SendAsync(request, saveTo is null ? HttpCompletionOption.ResponseContentRead : HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new DslRuntimeException($"{method} {uri.GetLeftPart(UriPartial.Path)} timed out after {client.Timeout.TotalSeconds:0.##}s");
        }
        using (response)
        {
            // An error answer is not the file that was asked for: it stays readable in Body.
            var saved = saveTo is not null && response.IsSuccessStatusCode;
            var body = string.Empty;
            if (saved)
            {
                FileSystem.EnsureParent(saveTo!);
                await using var file = File.Create(saveTo!);
                await response.Content.CopyToAsync(file, cancellationToken);
            }
            else body = await response.Content.ReadAsStringAsync(cancellationToken);
            stopwatch.Stop();
            var record = ValueConverter.NewRecord();
            record["StatusCode"] = (decimal)(int)response.StatusCode;
            record["IsSuccess"] = response.IsSuccessStatusCode;
            record["Body"] = body;
            record["Json"] = saved ? null : JsonData.TryParse(body);
            record["File"] = saved ? saveTo : null;
            record["ContentType"] = response.Content.Headers.ContentType?.MediaType;
            record["ElapsedMs"] = (decimal)stopwatch.ElapsedMilliseconds;
            var headers = ValueConverter.NewRecord();
            foreach (var (name, values) in response.Headers.Concat(response.Content.Headers)) headers[name] = string.Join(", ", values);
            record["Headers"] = headers;

            if (command.Param("output") is not null) Web.SetOutput(command, context, record);
            else if (!response.IsSuccessStatusCode)
            {
                throw new DslRuntimeException($"{method} {uri.GetLeftPart(UriPartial.Path)} returned {(int)response.StatusCode} {response.ReasonPhrase}");
            }
        }
    }

    private static async Task<HttpContent?> BuildContentAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var type = command.Text(context, "bodytype", "json").ToLowerInvariant();
        var body = command.Param("body") is null ? null : command.Value(context, "body");
        switch (type)
        {
            case "formdata":
                var form = new MultipartFormDataContent();
                if (body is IDictionary<string, object?> fields)
                {
                    foreach (var (key, value) in fields) form.Add(new StringContent(ValueConverter.ToText(value)), key);
                }
                if (command.Param("file") is not null)
                {
                    var path = Path.GetFullPath(command.Text(context, "file"));
                    if (!File.Exists(path)) throw new DslRuntimeException($"File not found: {path}");
                    var file = new ByteArrayContent(await File.ReadAllBytesAsync(path, cancellationToken));
                    file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
                    form.Add(file, "file", Path.GetFileName(path));
                }
                return form;
            case "urlencoded":
                return body is IDictionary<string, object?> pairs
                    ? new FormUrlEncodedContent(pairs.Select(pair => KeyValuePair.Create(pair.Key, ValueConverter.ToText(pair.Value))))
                    : body is null ? null : new StringContent(ValueConverter.ToText(body), Encoding.UTF8, "application/x-www-form-urlencoded");
            case "json":
                if (body is null) return null;
                // Records and lists are serialized; text is sent as written (it is usually JSON already).
                var json = body is string text ? text : JsonSerializer.Serialize(body);
                return new StringContent(json, Encoding.UTF8, "application/json");
            case "xml":
                return body is null ? null : new StringContent(ValueConverter.ToText(body), Encoding.UTF8, "application/xml");
            case "text":
                return body is null ? null : new StringContent(ValueConverter.ToText(body), Encoding.UTF8, "text/plain");
            default:
                throw new DslRuntimeException($"Unknown --bodytype '{type}'");
        }
    }

    /// <summary>
    /// <c>--query:"page=2,search=$term$"</c>: appended to the URL's query string with every name and
    /// value URL-encoded (values may contain spaces, commas from variables, Turkish letters...).
    /// </summary>
    private static Uri WithQuery(Uri uri, CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("query") is not { } raw) return uri;
        var pairs = raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(pair =>
        {
            var separator = pair.IndexOf('=');
            if (separator <= 0) throw new DslRuntimeException($"--query entry '{pair}' must look like name=value");
            var name = Uri.EscapeDataString(pair[..separator].Trim());
            var value = Uri.EscapeDataString(context.Interpolate(pair[(separator + 1)..].Trim()));
            return $"{name}={value}";
        });
        var builder = new UriBuilder(uri);
        var existing = builder.Query.TrimStart('?');
        builder.Query = string.Join("&", existing.Length > 0 ? pairs.Prepend(existing) : pairs);
        return builder.Uri;
    }

    /// <summary><c>--headers:"Accept=application/json,Authorization=Bearer $token$"</c>; Content-Type goes to the body.</summary>
    private static void ApplyHeaders(HttpRequestMessage request, CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("headers") is not { } raw) return;
        foreach (var pair in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var separator = pair.IndexOf('=');
            if (separator <= 0) throw new DslRuntimeException($"--headers entry '{pair}' must look like Name=Value");
            var name = pair[..separator].Trim();
            var value = context.Interpolate(pair[(separator + 1)..].Trim());
            if (name.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
            {
                if (request.Content is not null) request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(value);
            }
            else if (!request.Headers.TryAddWithoutValidation(name, value))
            {
                request.Content?.Headers.TryAddWithoutValidation(name, value);
            }
        }
    }

    private async Task ApplyAuthAsync(HttpRequestMessage request, CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (command.Param("authtype") is null) return;
        if (command.Param("credential") is null) throw new DslRuntimeException("--authtype needs --credential");
        var secret = await Credentials.ResolveAsync(command.Value(context, "credential"), credentials, cancellationToken);
        // Masked like other credential passwords: a response or error that echoes it must not log it.
        if (secret.Password.Length > 0) context.Secrets.Add(secret.Password);
        switch (command.Text(context, "authtype").ToLowerInvariant())
        {
            case "basic":
                var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{secret.Username}:{secret.Password}"));
                context.Secrets.Add(basic);
                request.Headers.Authorization = new AuthenticationHeaderValue("Basic", basic);
                break;
            case "bearer":
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret.Password);
                break;
            case "apikey":
                request.Headers.TryAddWithoutValidation(command.Text(context, "apikey", "X-API-Key"), secret.Password);
                break;
            default:
                throw new DslRuntimeException($"Unknown --authtype '{command.Param("authtype")}'");
        }
    }
}
