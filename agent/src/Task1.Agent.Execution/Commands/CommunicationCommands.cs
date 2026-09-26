using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Execution.Variables;

namespace Task1.Agent.Execution.Commands;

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

    public static IEnumerable<string> SplitList(string text) =>
        text.Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
}

/// <summary><c>mail --action:send</c> through SMTP (MailKit).</summary>
public sealed class MailExecutor(ICredentialProvider? credentials = null) : ICommandExecutor
{
    public string CommandType => "mail";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (!command.Required("action").Equals("send", StringComparison.OrdinalIgnoreCase))
        {
            throw new DslRuntimeException($"Unknown mail action '{command.Param("action")}'");
        }

        var message = new MimeMessage();
        message.From.Add(MailboxAddress.Parse(command.Text(context, "from")));
        AddAddresses(message.To, command, context, "to");
        AddAddresses(message.Cc, command, context, "cc");
        AddAddresses(message.Bcc, command, context, "bcc");
        if (message.To.Count == 0) throw new DslRuntimeException("--to has no recipients");
        message.Subject = command.Text(context, "subject");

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

        var port = (int)command.Number(context, "port");
        var security = !command.Bool(context, "ssl", true) ? SecureSocketOptions.None
            : port == 465 ? SecureSocketOptions.SslOnConnect
            : SecureSocketOptions.StartTls;

        using var client = new SmtpClient { Timeout = 60_000 };
        await client.ConnectAsync(command.Text(context, "smtp"), port, security, cancellationToken);
        if (command.Param("credential") is not null)
        {
            var secret = await Credentials.ResolveAsync(command.Value(context, "credential"), credentials, cancellationToken);
            await client.AuthenticateAsync(secret.Username, secret.Password, cancellationToken);
        }
        await client.SendAsync(message, cancellationToken);
        await client.DisconnectAsync(quit: true, cancellationToken);
        context.Log(ExecutionLogLevel.Info, $"Mail '{message.Subject}' sent to {message.To.Count + message.Cc.Count + message.Bcc.Count} recipient(s)");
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

        using var handler = new SocketsHttpHandler { AllowAutoRedirect = command.Bool(context, "followredirects", true) };
        if (command.Bool(context, "ignoresslerrors", false))
        {
            handler.SslOptions.RemoteCertificateValidationCallback = (_, _, _, _) => true;
        }
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 30)) };
        using var request = new HttpRequestMessage(method, uri) { Content = await BuildContentAsync(command, context, cancellationToken) };
        ApplyHeaders(request, command, context);
        await ApplyAuthAsync(request, command, context, cancellationToken);

        var stopwatch = Stopwatch.StartNew();
        HttpResponseMessage response;
        try
        {
            response = await client.SendAsync(request, cancellationToken);
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new DslRuntimeException($"{method} {uri.GetLeftPart(UriPartial.Path)} timed out after {client.Timeout.TotalSeconds:0.##}s");
        }
        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            stopwatch.Stop();
            var record = ValueConverter.NewRecord();
            record["StatusCode"] = (decimal)(int)response.StatusCode;
            record["IsSuccess"] = response.IsSuccessStatusCode;
            record["Body"] = body;
            record["Json"] = TryParseJson(body);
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

    /// <summary><c>--headers:"Accept=application/json,Authorization=Bearer $token"</c>; Content-Type goes to the body.</summary>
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
        switch (command.Text(context, "authtype").ToLowerInvariant())
        {
            case "basic":
                request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{secret.Username}:{secret.Password}")));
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

    /// <summary>JSON objects become records, arrays lists, numbers decimals; invalid JSON gives null.</summary>
    public static object? TryParseJson(string text)
    {
        var trimmed = text.TrimStart();
        if (trimmed.Length == 0 || (trimmed[0] != '{' && trimmed[0] != '[')) return null;
        try
        {
            using var document = JsonDocument.Parse(text);
            return FromJson(document.RootElement);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static object? FromJson(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Object => element.EnumerateObject().Aggregate(ValueConverter.NewRecord(), (record, property) =>
        {
            record[property.Name] = FromJson(property.Value);
            return record;
        }),
        JsonValueKind.Array => element.EnumerateArray().Select(FromJson).ToList(),
        JsonValueKind.String => element.GetString(),
        JsonValueKind.Number => element.TryGetDecimal(out var number) ? number : (object?)element.GetDouble().ToString(System.Globalization.CultureInfo.InvariantCulture),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null,
    };
}
