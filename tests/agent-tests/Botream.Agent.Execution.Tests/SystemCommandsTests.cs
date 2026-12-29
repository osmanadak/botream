using System.Net;
using System.Net.Sockets;
using System.Text;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Engine;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public sealed class SystemCommandsTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-system").FullName;

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        Directory.Delete(_folder, recursive: true);
    }

    private string At(string relative) => Path.Combine(_folder, relative);

    private static ExecutionEngine SystemEngine(ITaskResolver? resolver = null)
    {
        ExecutionEngine? engine = null;
        engine = CreateEngine(
            new FileExecutor(), new FolderExecutor(), new DatabaseExecutor(), new RunExecutor(),
            new MailExecutor(), new RestApiExecutor(), new RunTaskExecutor(() => engine!, resolver));
        return engine;
    }

    private static void AssertCompleted(ExecutionResult result, CollectingSink log) =>
        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));

    [Fact]
    public async Task Files_go_to_base64_text_and_back()
    {
        var bytes = new byte[] { 0x25, 0x50, 0x44, 0x46, 0x00, 0xFF, 0xFE, 0x10 };
        await File.WriteAllBytesAsync(At("doc.pdf"), bytes);
        var (result, context, log) = await RunAsync(
        [
            Cmd("file", P("action", "tobase64"), P("path", At("doc.pdf")), P("output", "data")),
            Cmd("file", P("action", "frombase64"), P("path", At("out\\copy.pdf")), P("content", "$data$")),
            // As APIs send it: a data URL, line breaks, URL-safe characters without padding.
            Cmd("file", P("action", "frombase64"), P("path", At("out\\url.pdf")), P("content", "data:application/pdf;base64,JVBERgD_\n_hA")),
        ], engine: SystemEngine());

        AssertCompleted(result, log);
        Assert.Equal("JVBERgD//hA=", context.GetVariable("data"));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(At("out\\copy.pdf")));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(At("out\\url.pdf")));

        var (broken, _, _) = await RunAsync([Cmd("file", P("action", "frombase64"), P("path", At("bad.bin")), P("content", "not base64!"))], engine: SystemEngine());
        Assert.Equal("--content is not valid Base64 text", broken.Error?.Message);
    }

    [Fact]
    public async Task File_and_folder_commands_work_together()
    {
        var (result, context, log) = await RunAsync(
        [
            Cmd("folder", P("action", "create"), P("path", At("in\\sub"))),
            Cmd("file", P("action", "write"), P("path", At("in\\a.txt")), P("content", "Hello")),
            Cmd("file", P("action", "append"), P("path", At("in\\a.txt")), P("content", " World")),
            Cmd("file", P("action", "copy"), P("source", At("in\\a.txt")), P("destination", At("in\\sub"))),
            Cmd("file", P("action", "rename"), P("path", At("in\\sub\\a.txt")), P("newname", "b.csv")),
            Cmd("file", P("action", "read"), P("path", At("in\\sub\\b.csv")), P("output", "text")),
            Cmd("file", P("action", "getinfo"), P("path", At("in\\a.txt")), P("output", "info")),
            Cmd("folder", P("action", "listfiles"), P("path", At("in")), P("filter", "*.csv"), P("subfolder", "true"), P("output", "csvs")),
            Cmd("folder", P("action", "copy"), P("source", At("in")), P("destination", At("copy"))),
            Cmd("folder", P("action", "move"), P("source", At("copy")), P("destination", At("moved"))),
            Cmd("file", P("action", "wait"), P("path", At("moved\\a.txt")), P("timeout", "2")),
            Cmd("folder", P("action", "empty"), P("path", At("in"))),
            Cmd("folder", P("action", "exists"), P("path", At("in\\sub")), P("output", "subExists")),
            Cmd("folder", P("action", "delete"), P("path", At("moved")), P("force", "true")),
            Cmd("file", P("action", "exists"), P("path", At("moved\\a.txt")), P("output", "movedExists")),
        ], engine: SystemEngine());

        AssertCompleted(result, log);
        Assert.Equal("Hello World", context.GetVariable("text"));
        Assert.Equal(11m, ((Dictionary<string, object?>)context.GetVariable("info")!)["Size"]);
        Assert.Equal([At("in\\sub\\b.csv")], (List<object?>)context.GetVariable("csvs")!);
        Assert.Equal(false, context.GetVariable("subExists"));
        Assert.Equal(false, context.GetVariable("movedExists"));
    }

    [Fact]
    public async Task File_errors_are_clear()
    {
        System.IO.File.WriteAllText(At("x.txt"), "x");
        var (overwrite, _, _) = await RunAsync(
            [Cmd("file", P("action", "copy"), P("source", At("x.txt")), P("destination", At("x.txt")))], engine: SystemEngine());
        Assert.Contains("--overwrite:true", overwrite.Error!.Message);

        Directory.CreateDirectory(At("full"));
        System.IO.File.WriteAllText(At("full\\f.txt"), "f");
        var (notEmpty, _, _) = await RunAsync([Cmd("folder", P("action", "delete"), P("path", At("full")))], engine: SystemEngine());
        Assert.Contains("--force:true", notEmpty.Error!.Message);

        var (wait, _, _) = await RunAsync([Cmd("file", P("action", "wait"), P("path", At("never.txt")), P("timeout", "0.3"))], engine: SystemEngine());
        Assert.Contains("did not become available", wait.Error!.Message);
    }

    [Fact]
    public async Task Database_sessions_query_with_typed_parameters()
    {
        var first = $"Data Source={At("a.db")}";
        var second = $"Data Source={At("b.db")}";
        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "minTotal"), P("type", "number"), P("value", "15")),
            Cmd("database", P("action", "connect"), P("provider", "sqlite"), P("connectionstring", first), P("session", "Shop")),
            Cmd("database", P("action", "connect"), P("provider", "sqlite"), P("connectionstring", second), P("session", "Audit")),
            Cmd("database", P("action", "execute"), P("session", "Shop"), P("query", "CREATE TABLE Orders (Id INTEGER, Customer TEXT, Total REAL)")),
            Cmd("database", P("action", "execute"), P("session", "Shop"), P("query", "INSERT INTO Orders VALUES (1, 'Ali', 10.5), (2, 'Ayse, Jr.', 20)"), P("output", "inserted")),
            Cmd("database", P("action", "query"), P("session", "Shop"), P("query", "SELECT * FROM Orders WHERE Total > @min ORDER BY Id"), P("params", "min=$minTotal$"), P("output", "rows")),
            Cmd("database", P("action", "execute"), P("session", "Audit"), P("query", "CREATE TABLE Log (Message TEXT)")),
            Cmd("database", P("action", "execute"), P("session", "Audit"), P("query", "INSERT INTO Log VALUES (@m)"), P("params", "m=$rows[0].Customer$")),
            Cmd("database", P("action", "query"), P("session", "Audit"), P("query", "SELECT Message FROM Log"), P("output", "log")),
            Cmd("database", P("action", "disconnect"), P("session", "Shop")),
        ], engine: SystemEngine());

        AssertCompleted(result, log);
        Assert.Equal(2m, context.GetVariable("inserted"));
        var rows = (List<object?>)context.GetVariable("rows")!;
        var row = Assert.IsType<Dictionary<string, object?>>(Assert.Single(rows));
        Assert.Equal(2m, row["Id"]);
        Assert.Equal(20m, row["Total"]);
        Assert.Equal("Ayse, Jr.", ((Dictionary<string, object?>)((List<object?>)context.GetVariable("log")!)[0]!)["Message"]);
    }

    [Fact]
    public async Task Run_captures_output_and_exit_codes()
    {
        var (result, context, log) = await RunAsync(
        [
            Cmd("run", P("program", "cmd"), P("arguments", "/c echo hello"), P("captureoutput", "true"), P("output", "text")),
            Cmd("run", P("program", "cmd"), P("arguments", "/c exit 3"), P("waitforexit", "true"), P("output", "code")),
        ], engine: SystemEngine());

        AssertCompleted(result, log);
        Assert.Equal("hello", context.GetVariable("text"));
        Assert.Equal(3m, context.GetVariable("code"));

        var (timeout, _, _) = await RunAsync(
            [Cmd("run", P("program", "powershell"), P("arguments", "-NoProfile -Command Start-Sleep 30"), P("captureoutput", "true"), P("timeout", "1"))],
            engine: SystemEngine());
        Assert.Contains("did not exit within 1s and was stopped", timeout.Error!.Message);
    }

    [Fact]
    public async Task Run_starts_programs_without_waiting_and_never_closes_them()
    {
        var started = System.Diagnostics.Stopwatch.StartNew();
        var (result, context, log) = await RunAsync(
            [Cmd("run", P("program", "powershell"), P("arguments", "-NoProfile -WindowStyle Hidden -Command Start-Sleep 20"), P("output", "pid"))],
            engine: SystemEngine());
        AssertCompleted(result, log);
        Assert.True(started.Elapsed < TimeSpan.FromSeconds(10), $"run waited {started.Elapsed}");
        using var process = System.Diagnostics.Process.GetProcessById((int)(decimal)context.GetVariable("pid")!);

        Assert.False(process.HasExited);
        process.Kill(entireProcessTree: true);

        // Waiting with a timeout fails the command but leaves the program running (it ends by itself shortly).
        var (timeout, _, _) = await RunAsync(
            [Cmd("run", P("program", "powershell"), P("arguments", "-NoProfile -WindowStyle Hidden -Command Start-Sleep 4"), P("waitforexit", "true"), P("timeout", "1"))],
            engine: SystemEngine());
        Assert.Contains("did not exit within 1s (it is still running)", timeout.Error!.Message);
    }

    [Fact]
    public async Task Runtask_maps_inputs_and_outputs()
    {
        var child = new ResolvedTask("Double", [
            Cmd("input", P("name", "amount"), P("type", "number")),
            Cmd("set", P("name", "result"), P("type", "number"), P("value", "$amount$")),
            Cmd("variable", P("action", "add"), P("name", "result"), P("value", "$amount$")),
            Cmd("output", P("name", "result"), P("type", "number")),
        ]);
        var failing = new ResolvedTask("Broken", [Cmd("file", P("action", "read"), P("path", At("missing.txt")), P("output", "x"))]);
        var loop = new ResolvedTask("Loop", [Cmd("runtask", P("name", "Loop"))]);
        var resolver = new InMemoryTaskResolver([child, failing, loop]);

        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "price"), P("type", "number"), P("value", "21")),
            Cmd("runtask", P("name", "double"), P("amount", "$price$"), P("resultTo", "doubled")),
        ], engine: SystemEngine(resolver));
        AssertCompleted(result, log);
        Assert.Equal(42m, context.GetVariable("doubled"));
        Assert.False(context.HasVariable("amount"));

        var (broken, _, _) = await RunAsync([Cmd("runtask", P("name", "Broken"))], engine: SystemEngine(resolver));
        Assert.StartsWith("Task 'Broken' failed at line", broken.Error!.Message);

        var (recursive, _, _) = await RunAsync([Cmd("runtask", P("name", "Loop"))], engine: SystemEngine(resolver));
        Assert.Contains("nested more than", recursive.Error!.Message);
    }

    [Fact]
    public async Task Mail_oauth2_fetches_a_token_for_the_application_and_explains_refusals()
    {
        using var server = new FakeHttpServer();
        var previous = MailOAuth.TokenUrl;
        MailOAuth.TokenUrl = tenant => $"{server.Url}{tenant}/oauth2/v2.0/token";
        try
        {
            Assert.Equal("tok-123", await MailOAuth.TokenAsync("contoso.onmicrosoft.com", "app-id", "s3cret", CancellationToken.None));

            var refused = await Assert.ThrowsAsync<DslRuntimeException>(() => MailOAuth.TokenAsync("contoso.onmicrosoft.com", "app-id", "wrong", CancellationToken.None));
            Assert.Equal("Microsoft 365 refused the application sign-in for tenant 'contoso.onmicrosoft.com': AADSTS7000215: Invalid client secret provided.", refused.Message);
            Assert.DoesNotContain("wrong", refused.Message);

            var empty = await Assert.ThrowsAsync<DslRuntimeException>(() => MailOAuth.TokenAsync("t", "", "", CancellationToken.None));
            Assert.Contains("application (client) id", empty.Message);

            // The mail commands insist on the parameters before they talk to anyone.
            var credential = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase) { ["Username"] = "app-id", ["Password"] = "s3cret" };
            var (noTenant, _, _) = await RunAsync(
            [
                Cmd("input", P("name", "app"), P("type", "record")),
                Cmd("mail", P("action", "read"), P("server", "127.0.0.1"), P("port", "1"), P("ssl", "false"), P("credential", "$app$"), P("authtype", "oauth2"), P("mailbox", "robot@contoso.com"), P("output", "m")),
            ], new Dictionary<string, object?> { ["app"] = credential }, SystemEngine());
            Assert.True(noTenant.Error!.Message.Contains("--tenant") || noTenant.Error.Message.Contains("refused", StringComparison.OrdinalIgnoreCase), noTenant.Error.Message);
            var (badType, _, _) = await RunAsync(
            [
                Cmd("input", P("name", "app"), P("type", "record")),
                Cmd("mail", P("action", "read"), P("server", "127.0.0.1"), P("port", "1"), P("ssl", "false"), P("credential", "$app$"), P("authtype", "kerberos"), P("output", "m")),
            ], new Dictionary<string, object?> { ["app"] = credential }, SystemEngine());
            Assert.Contains("Unknown --authtype 'kerberos'", badType.Error!.Message);
        }
        finally
        {
            MailOAuth.TokenUrl = previous;
        }
    }

    [Fact]
    public async Task Restapi_sends_json_and_auth_and_parses_the_response()
    {
        using var server = new FakeHttpServer();
        var credential = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase) { ["Username"] = "bot", ["Password"] = "s3cret" };
        var (result, context, log) = await RunAsync(
        [
            Cmd("input", P("name", "cred"), P("type", "record")),
            Cmd("set", P("name", "token"), P("type", "string"), P("value", "abc")),
            Cmd("restapi", P("action", "post"), P("url", server.Url + "echo"), P("headers", "X-Trace=$token$,Accept=application/json"),
                P("body", "{\"name\":\"Ali\"}"), P("credential", "$cred$"), P("authtype", "basic"), P("output", "response")),
            Cmd("restapi", P("action", "get"), P("url", server.Url + "fail"), P("output", "failed")),
        ], new Dictionary<string, object?> { ["cred"] = credential }, SystemEngine());

        AssertCompleted(result, log);
        var response = (Dictionary<string, object?>)context.GetVariable("response")!;
        Assert.Equal(200m, response["StatusCode"]);
        Assert.Equal(true, response["IsSuccess"]);
        var json = (Dictionary<string, object?>)response["Json"]!;
        Assert.Equal("POST", json["method"]);
        Assert.Equal("abc", json["trace"]);
        Assert.Equal("Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("bot:s3cret")), json["auth"]);
        // The password and the header made from it are masked if a response or error shows them.
        Assert.Equal("auth *** and Basic ***", context.Secrets.Redact("auth s3cret and Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("bot:s3cret"))));
        Assert.Equal("{\"name\":\"Ali\"}", json["body"]);
        Assert.Equal(500m, ((Dictionary<string, object?>)context.GetVariable("failed")!)["StatusCode"]);

        var (unchecked_, _, _) = await RunAsync([Cmd("restapi", P("action", "get"), P("url", server.Url + "fail"))], engine: SystemEngine());
        Assert.Contains("returned 500", unchecked_.Error!.Message);
    }

    [Fact]
    public async Task Restapi_query_params_are_url_encoded_and_json_reads_the_response()
    {
        using var server = new FakeHttpServer();
        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "term"), P("type", "string"), P("value", "çay, şeker")),
            Cmd("restapi", P("action", "get"), P("url", server.Url + "echo?lang=tr"), P("query", "q=$term$,page=2"), P("output", "response")),
            Cmd("json", P("action", "getvalue"), P("source", "$response.Json$"), P("path", "target"), P("output", "target")),
        ], engine: CreateEngine(new RestApiExecutor(), new JsonExecutor()));

        AssertCompleted(result, log);
        Assert.Equal("/echo?lang=tr&q=%C3%A7ay%2C%20%C5%9Feker&page=2", context.GetVariable("target"));
    }

    [Fact]
    public async Task Restapi_saves_a_successful_response_to_a_file()
    {
        using var server = new FakeHttpServer();
        var file = At(@"downloads\echo.json");
        var failed = At("failed.bin");
        var (result, context, log) = await RunAsync(
        [
            Cmd("restapi", P("action", "get"), P("url", server.Url + "echo"), P("saveto", file), P("output", "response")),
            Cmd("restapi", P("action", "get"), P("url", server.Url + "fail"), P("saveto", failed), P("output", "error")),
        ], engine: SystemEngine());

        AssertCompleted(result, log);
        var response = (Dictionary<string, object?>)context.GetVariable("response")!;
        Assert.Equal(file, response["File"]);
        Assert.Equal(string.Empty, response["Body"]);
        Assert.Contains("\"method\":\"GET\"", System.IO.File.ReadAllText(file));
        // An error answer is not saved as the file; its text stays in Body.
        var error = (Dictionary<string, object?>)context.GetVariable("error")!;
        Assert.Null(error["File"]);
        Assert.Equal("boom", error["Body"]);
        Assert.False(System.IO.File.Exists(failed));
    }

    [Fact]
    public async Task Mail_is_sent_over_smtp_with_attachment()
    {
        using var smtp = new FakeSmtpServer();
        System.IO.File.WriteAllText(At("report.txt"), "report body");
        var (result, _, log) = await RunAsync(
        [
            Cmd("mail", P("action", "send"), P("smtp", "127.0.0.1"), P("port", smtp.Port.ToString()), P("ssl", "false"),
                P("from", "bot@example.com"), P("to", "a@example.com; b@example.com"), P("subject", "Daily report"),
                P("body", "<b>Done</b>"), P("bodytype", "html"), P("attachment", At("report.txt"))),
        ], engine: SystemEngine());

        AssertCompleted(result, log);
        var session = await smtp.Received;
        Assert.Equal(2, session.Recipients.Count);
        Assert.Contains("Subject: Daily report", session.Data);
        Assert.Contains("report.txt", session.Data);
    }

    /// <summary>Minimal HTTP/1.1 server: /echo returns the request as JSON, anything else 500.</summary>
    private sealed class FakeHttpServer : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);

        public FakeHttpServer()
        {
            _listener.Start();
            _ = Task.Run(AcceptLoopAsync);
        }

        public string Url => $"http://127.0.0.1:{((IPEndPoint)_listener.LocalEndpoint).Port}/";

        private async Task AcceptLoopAsync()
        {
            while (true)
            {
                TcpClient client;
                try
                {
                    client = await _listener.AcceptTcpClientAsync();
                }
                catch (Exception)
                {
                    return;
                }
                _ = Task.Run(() => HandleAsync(client));
            }
        }

        private static async Task HandleAsync(TcpClient client)
        {
            using (client)
            {
                var stream = client.GetStream();
                var reader = new StreamReader(stream, Encoding.UTF8);
                var requestLine = (await reader.ReadLineAsync())!.Split(' ');
                var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (var line = await reader.ReadLineAsync(); !string.IsNullOrEmpty(line); line = await reader.ReadLineAsync())
                {
                    var colon = line.IndexOf(':');
                    headers[line[..colon]] = line[(colon + 1)..].Trim();
                }
                var buffer = new char[int.Parse(headers.GetValueOrDefault("Content-Length", "0"))];
                if (buffer.Length > 0) await reader.ReadBlockAsync(buffer);

                var path = requestLine[1].Split('?')[0];
                // A Microsoft-like token endpoint: the right client secret gets a token, anything else the usual error JSON.
                if (path.EndsWith("/oauth2/v2.0/token", StringComparison.Ordinal))
                {
                    var form = new string(buffer);
                    var good = form.Contains("client_secret=s3cret") && form.Contains("grant_type=client_credentials") && form.Contains("outlook.office365.com");
                    var json = good
                        ? """{"token_type":"Bearer","expires_in":3599,"access_token":"tok-123"}"""
                        : """{"error":"invalid_client","error_description":"AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x"}""";
                    var payload = Encoding.UTF8.GetBytes(json);
                    await stream.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 {(good ? "200 OK" : "401 Unauthorized")}\r\nContent-Type: application/json\r\nContent-Length: {payload.Length}\r\nConnection: close\r\n\r\n"));
                    await stream.WriteAsync(payload);
                    return;
                }
                var ok = path == "/echo";
                var body = ok
                    ? System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["method"] = requestLine[0],
                        ["target"] = requestLine[1],
                        ["trace"] = headers.GetValueOrDefault("X-Trace", ""),
                        ["auth"] = headers.GetValueOrDefault("Authorization", ""),
                        ["body"] = new string(buffer),
                    })
                    : "boom";
                var bytes = Encoding.UTF8.GetBytes(body);
                var head = $"HTTP/1.1 {(ok ? "200 OK" : "500 Internal Server Error")}\r\nContent-Type: {(ok ? "application/json" : "text/plain")}\r\nContent-Length: {bytes.Length}\r\nConnection: close\r\n\r\n";
                await stream.WriteAsync(Encoding.ASCII.GetBytes(head));
                await stream.WriteAsync(bytes);
            }
        }

        public void Dispose() => _listener.Stop();
    }

    private sealed record SmtpSession(List<string> Recipients, string Data);

    /// <summary>Accepts one SMTP conversation without TLS or auth and records what was sent.</summary>
    private sealed class FakeSmtpServer : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);

        public FakeSmtpServer()
        {
            _listener.Start();
            Received = Task.Run(ServeAsync);
        }

        public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

        public Task<SmtpSession> Received { get; }

        private async Task<SmtpSession> ServeAsync()
        {
            using var client = await _listener.AcceptTcpClientAsync();
            var stream = client.GetStream();
            var reader = new StreamReader(stream, Encoding.ASCII);
            var writer = new StreamWriter(stream, Encoding.ASCII) { NewLine = "\r\n", AutoFlush = true };
            var recipients = new List<string>();
            var data = new StringBuilder();
            await writer.WriteLineAsync("220 fake ESMTP");
            while (await reader.ReadLineAsync() is { } line)
            {
                var verb = line.Split(' ')[0].ToUpperInvariant();
                switch (verb)
                {
                    case "EHLO":
                    case "HELO":
                        await writer.WriteLineAsync("250 fake");
                        break;
                    case "RCPT":
                        recipients.Add(line);
                        await writer.WriteLineAsync("250 OK");
                        break;
                    case "DATA":
                        await writer.WriteLineAsync("354 End with <CRLF>.<CRLF>");
                        for (var body = await reader.ReadLineAsync(); body is not null && body != "."; body = await reader.ReadLineAsync()) data.AppendLine(body);
                        await writer.WriteLineAsync("250 Queued");
                        break;
                    case "QUIT":
                        await writer.WriteLineAsync("221 Bye");
                        return new SmtpSession(recipients, data.ToString());
                    default:
                        await writer.WriteLineAsync("250 OK");
                        break;
                }
            }
            return new SmtpSession(recipients, data.ToString());
        }

        public void Dispose() => _listener.Stop();
    }
}
