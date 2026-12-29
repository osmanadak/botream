using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

public sealed class WebCaptureBridgeTests : IAsyncDisposable
{
    private readonly int _port = FreePort();
    private readonly WebCaptureBridge _bridge;

    public WebCaptureBridgeTests()
    {
        // Not the installed agent's pinned extension (HKLM): any extension, as in development.
        WebCaptureBridge.AllowedExtensionIds = new HashSet<string>();
        _bridge = new WebCaptureBridge(new AgentActivityLog(), NullLogger<WebCaptureBridge>.Instance, _port);
        Assert.True(_bridge.Start());
    }

    public ValueTask DisposeAsync() => _bridge.DisposeAsync();

    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    /// <summary>Connects and pairs, as the extension does the first time (the agent issues a key).</summary>
    private Task<ClientWebSocket> ConnectAsync(string origin) => ConnectAsync(origin, _port);

    private static async Task<ClientWebSocket> ConnectAsync(string origin, int port)
    {
        var client = await OpenAsync(origin, port);
        await SendAsync(client, new { type = "hello", version = "0.3.0", browser = "Chrome", nonce = ExtensionPairings.NewNonce() });
        Assert.Equal("auth:pair", (await ReceiveAsync(client)).GetProperty("type").GetString());
        Assert.Equal("auth:ok", (await ReceiveAsync(client)).GetProperty("type").GetString());
        return client;
    }

    /// <summary>The WebSocket only, before hello.</summary>
    private static async Task<ClientWebSocket> OpenAsync(string origin, int port)
    {
        var client = new ClientWebSocket();
        client.Options.SetRequestHeader("Origin", origin);
        await client.ConnectAsync(new Uri($"ws://127.0.0.1:{port}/"), CancellationToken.None);
        return client;
    }

    private static async Task<JsonElement> ReceiveAsync(ClientWebSocket client)
    {
        var buffer = new byte[4096];
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var result = await client.ReceiveAsync(buffer, timeout.Token);
        return JsonSerializer.Deserialize<JsonElement>(buffer.AsSpan(0, result.Count));
    }

    private static Task SendAsync(ClientWebSocket client, object message) =>
        client.SendAsync(JsonSerializer.SerializeToUtf8Bytes(message), WebSocketMessageType.Text, true, CancellationToken.None);

    private async Task WaitUntil(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++) await Task.Delay(20);
        Assert.True(condition());
    }

    [Fact]
    public async Task An_installed_agent_accepts_only_the_Botream_extension()
    {
        WebCaptureBridge.AllowedExtensionIds = new HashSet<string> { "abcdefghijklmnopabcdefghijklmnop" };
        try
        {
            using var botream = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
            Assert.Equal(WebSocketState.Open, botream.State);
            await Assert.ThrowsAnyAsync<WebSocketException>(() => ConnectAsync("chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba"));
            await Assert.ThrowsAnyAsync<WebSocketException>(() => ConnectAsync("https://example.com"));
        }
        finally
        {
            WebCaptureBridge.AllowedExtensionIds = new HashSet<string>();
        }
    }

    [Theory]
    [InlineData("chrome-extension://abcdefghijklmnopabcdefghijklmnop", true)]
    [InlineData("chrome-extension://ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP/", true)]
    [InlineData("chrome-extension://abc", false)]
    [InlineData("chrome-extension://qrstuvwxyzqrstuvwxyzqrstuvwxyzqr", false)]
    [InlineData("moz-extension://abcdefghijklmnopabcdefghijklmnop", false)]
    [InlineData("", false)]
    public void Extension_origins_must_be_real_extension_ids(string origin, bool allowed) =>
        Assert.Equal(allowed, ExtensionOrigins.IsAllowed(origin, new HashSet<string>()));

    [Fact]
    public async Task Relays_a_capture_between_agent_and_extension()
    {
        using var extension = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        await WaitUntil(() => _bridge.IsExtensionConnected);

        var finished = new TaskCompletionSource<WebCaptureResult>();
        _bridge.CaptureFinished += result => finished.TrySetResult(result);
        Assert.True(await _bridge.StartCaptureAsync("cap-1"));

        var start = await ReceiveAsync(extension);
        Assert.Equal("capture:start", start.GetProperty("type").GetString());
        Assert.Equal("cap-1", start.GetProperty("captureId").GetString());

        // A result for some other capture is ignored.
        await SendAsync(extension, new { type = "capture:result", captureId = "other", status = "captured", element = new { selector = "#x" } });
        await SendAsync(extension, new { type = "capture:result", captureId = "cap-1", status = "captured", element = new { selector = "#submit", tagName = "button" } });
        var result = await finished.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("captured", result.Status);
        Assert.Equal("#submit", result.Element!.Value.GetProperty("selector").GetString());
    }

    [Fact]
    public async Task Reports_failure_when_the_extension_disconnects_mid_capture()
    {
        var extension = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        var finished = new TaskCompletionSource<WebCaptureResult>();
        _bridge.CaptureFinished += result => finished.TrySetResult(result);
        await _bridge.StartCaptureAsync("cap-2");

        extension.Abort();
        var result = await finished.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("failed", result.Status);
        Assert.False(_bridge.IsExtensionConnected);
    }

    [Fact]
    public async Task Offers_the_capture_to_every_browser_and_cancels_the_others_after_a_pick()
    {
        using var chrome = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        using var edge = await ConnectAsync("chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        await Task.Delay(100);
        var results = new List<WebCaptureResult>();
        _bridge.CaptureFinished += results.Add;
        Assert.True(await _bridge.StartCaptureAsync("cap-3"));

        Assert.Equal("capture:start", (await ReceiveAsync(chrome)).GetProperty("type").GetString());
        Assert.Equal("capture:start", (await ReceiveAsync(edge)).GetProperty("type").GetString());

        await SendAsync(edge, new { type = "capture:result", captureId = "cap-3", status = "captured", element = new { selector = "#email" } });
        var cancel = await ReceiveAsync(chrome);
        Assert.Equal("capture:cancel", cancel.GetProperty("type").GetString());
        Assert.Equal("cap-3", cancel.GetProperty("captureId").GetString());

        // A late answer from the other browser does not count.
        await SendAsync(chrome, new { type = "capture:result", captureId = "cap-3", status = "cancelled", message = "late" });
        await Task.Delay(200);
        var result = Assert.Single(results);
        Assert.Equal("#email", result.Element!.Value.GetProperty("selector").GetString());
    }

    [Fact]
    public async Task Keeps_capturing_while_another_browser_is_connected()
    {
        var chrome = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        using var edge = await ConnectAsync("chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        await Task.Delay(100);
        var results = new List<WebCaptureResult>();
        _bridge.CaptureFinished += results.Add;
        await _bridge.StartCaptureAsync("cap-4");
        await ReceiveAsync(edge);

        chrome.Abort();
        await Task.Delay(300);
        Assert.Empty(results);
        Assert.True(_bridge.IsExtensionConnected);

        await SendAsync(edge, new { type = "capture:result", captureId = "cap-4", status = "captured", element = new { selector = "#save" } });
        await WaitUntil(() => results.Count == 1);
        Assert.Equal("captured", results[0].Status);
    }

    [Fact]
    public async Task A_browser_ui_element_captured_first_wins_and_cancels_the_extension()
    {
        using var extension = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        var results = new List<WebCaptureResult>();
        _bridge.CaptureFinished += results.Add;
        Assert.True(await _bridge.StartCaptureAsync("cap-5"));
        Assert.Equal("capture:start", (await ReceiveAsync(extension)).GetProperty("type").GetString());

        var desktopElement = new Dictionary<string, object?> { ["by"] = "name", ["target"] = "Open", ["controlType"] = "Button", ["technology"] = "uia3" };
        Assert.True(await _bridge.FinishWithDesktopElementAsync("cap-5", desktopElement));
        var cancel = await ReceiveAsync(extension);
        Assert.Equal("capture:cancel", cancel.GetProperty("type").GetString());
        Assert.Equal("cap-5", cancel.GetProperty("captureId").GetString());

        // The extension's late pick and a second watcher result do not count.
        await SendAsync(extension, new { type = "capture:result", captureId = "cap-5", status = "captured", element = new { selector = "#late" } });
        Assert.False(await _bridge.FinishWithDesktopElementAsync("cap-5", desktopElement));
        await Task.Delay(200);
        var result = Assert.Single(results);
        Assert.Equal("captured", result.Status);
        Assert.Null(result.Element);
        Assert.Same(desktopElement, result.DesktopElement);
    }

    [Fact]
    public async Task A_browser_ui_element_after_the_extensions_pick_is_ignored()
    {
        using var extension = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        var results = new List<WebCaptureResult>();
        _bridge.CaptureFinished += results.Add;
        Assert.True(await _bridge.StartCaptureAsync("cap-6"));
        await ReceiveAsync(extension);

        await SendAsync(extension, new { type = "capture:result", captureId = "cap-6", status = "captured", element = new { selector = "#ok" } });
        await WaitUntil(() => results.Count == 1);
        Assert.False(await _bridge.FinishWithDesktopElementAsync("cap-6", new { by = "name", target = "Open" }));
        var result = Assert.Single(results);
        Assert.Null(result.DesktopElement);
        Assert.Equal("#ok", result.Element!.Value.GetProperty("selector").GetString());
    }

    /// <summary>Answers the "Cancel the capture?" question as the test says, remembering how it was asked.</summary>
    private sealed class FakeConfirmation : ICaptureCancelConfirmation
    {
        /// <summary>The dialog shown now (a new one each time it is asked).</summary>
        public TaskCompletionSource<bool> Answer { get; private set; } = new();
        public int Asked;
        public CancellationToken Token;

        public Task<bool> ConfirmAsync(CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref Asked);
            Token = cancellationToken;
            var answer = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            Answer = answer;
            cancellationToken.Register(() => answer.TrySetResult(false));
            return answer.Task;
        }
    }

    private async Task<(WebCaptureBridge Bridge, ClientWebSocket Extension, List<WebCaptureResult> Results)> StartWithConfirmationAsync(FakeConfirmation confirmation, string captureId)
    {
        var port = FreePort();
        var bridge = new WebCaptureBridge(new AgentActivityLog(), NullLogger<WebCaptureBridge>.Instance, port, confirmCancel: confirmation);
        Assert.True(bridge.Start());
        var extension = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop", port);
        for (var i = 0; i < 100 && !bridge.IsExtensionConnected; i++) await Task.Delay(20);
        var results = new List<WebCaptureResult>();
        bridge.CaptureFinished += results.Add;
        Assert.True(await bridge.StartCaptureAsync(captureId));
        Assert.Equal("capture:start", (await ReceiveAsync(extension)).GetProperty("type").GetString());
        return (bridge, extension, results);
    }

    [Fact]
    public async Task Esc_cancels_the_capture_only_once_the_user_confirms()
    {
        var keep = new FakeConfirmation();
        var (bridge, extension, results) = await StartWithConfirmationAsync(keep, "cap-esc-1");
        await using (bridge)
        using (extension)
        {
            var asking = bridge.HandleEscapeAsync("cap-esc-1");
            // A second Esc while the dialog is open does not ask again.
            await bridge.HandleEscapeAsync("cap-esc-1");
            Assert.Equal(1, keep.Asked);
            keep.Answer.SetResult(false);
            await asking;
            Assert.Empty(results);

            // Asked again and confirmed: the capture ends as cancelled and the browsers stop picking.
            var again = bridge.HandleEscapeAsync("cap-esc-1");
            keep.Answer.SetResult(true);
            await again;
            Assert.Equal(2, keep.Asked);
            var result = Assert.Single(results);
            Assert.Equal("cancelled", result.Status);
            Assert.Equal("capture:cancel", (await ReceiveAsync(extension)).GetProperty("type").GetString());
        }
    }

    [Fact]
    public async Task A_pick_while_asking_closes_the_dialog_and_wins()
    {
        var confirmation = new FakeConfirmation();
        var (bridge, extension, results) = await StartWithConfirmationAsync(confirmation, "cap-esc-2");
        await using (bridge)
        using (extension)
        {
            var asking = bridge.HandleEscapeAsync("cap-esc-2");
            await SendAsync(extension, new { type = "capture:result", captureId = "cap-esc-2", status = "captured", element = new { selector = "#go" } });
            await asking.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.True(confirmation.Token.IsCancellationRequested);
            await WaitUntil(() => results.Count == 1);
            var result = Assert.Single(results);
            Assert.Equal("captured", result.Status);
        }
    }

    [Fact]
    public async Task Without_a_dialog_Esc_cancels_right_away()
    {
        using var extension = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        var results = new List<WebCaptureResult>();
        _bridge.CaptureFinished += results.Add;
        Assert.True(await _bridge.StartCaptureAsync("cap-esc-3"));
        await ReceiveAsync(extension);

        await _bridge.HandleEscapeAsync("cap-esc-3");
        Assert.Equal("cancelled", Assert.Single(results).Status);
    }

    [Fact]
    public async Task Asks_the_browsers_for_an_extraction_preview_and_takes_the_one_with_the_page()
    {
        using var chrome = await ConnectAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
        using var edge = await ConnectAsync("chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba");
        await WaitUntil(() => _bridge.IsExtensionConnected);
        await Task.Delay(100);
        var columns = new[] { new Botream.Agent.Core.Interfaces.WebExtractColumn("Title", "./h3", "text") };

        var pending = _bridge.PreviewExtractAsync("https://shop.example/list?page=1", "li.card", columns, 5);
        var asked = await ReceiveAsync(chrome);
        Assert.Equal("extract:preview", asked.GetProperty("type").GetString());
        Assert.Equal("li.card", asked.GetProperty("item").GetString());
        Assert.Equal("./h3", asked.GetProperty("columns")[0].GetProperty("path").GetString());
        var requestId = asked.GetProperty("requestId").GetString();
        Assert.Equal(requestId, (await ReceiveAsync(edge)).GetProperty("requestId").GetString());

        // Edge has only the same site open; Chrome has the page itself and wins.
        await SendAsync(edge, new { type = "extract:preview:result", requestId, ok = true, match = "site", count = 9, rows = new[] { new[] { "Other" } }, url = "https://shop.example/", title = "Shop" });
        await SendAsync(chrome, new { type = "extract:preview:result", requestId, ok = true, match = "exact", count = 2, rows = new[] { new[] { "Lamp" }, new[] { "Desk" } }, url = "https://shop.example/list?page=1", title = "List" });
        var reply = JsonSerializer.SerializeToElement(await pending.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal(2, reply.GetProperty("count").GetInt32());
        Assert.Equal("Desk", reply.GetProperty("rows")[1][0].GetString());
        Assert.Equal("List", reply.GetProperty("title").GetString());

        // No browser has the page: the reason comes back.
        var missing = _bridge.PreviewExtractAsync("https://elsewhere.example/", "li", columns, 5);
        foreach (var browser in new[] { chrome, edge })
        {
            var id = (await ReceiveAsync(browser)).GetProperty("requestId").GetString();
            await SendAsync(browser, new { type = "extract:preview:result", requestId = id, ok = false, message = "The page is not open in this browser" });
        }
        var refused = JsonSerializer.SerializeToElement(await missing.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Equal("The page is not open in this browser", refused.GetProperty("reason").GetString());
    }

    [Theory]
    [InlineData("https://evil.example")]
    [InlineData("null")]
    public async Task Refuses_web_pages(string origin)
    {
        await Assert.ThrowsAsync<WebSocketException>(() => ConnectAsync(origin));
        Assert.False(_bridge.IsExtensionConnected);
    }

    [Fact]
    public async Task A_paired_extension_and_the_agent_prove_to_each_other_that_they_know_the_key()
    {
        const string origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
        // First connection: the agent issues the pairing, the extension keeps it.
        using var first = await OpenAsync(origin, _port);
        await SendAsync(first, new { type = "hello", version = "0.3.0", browser = "Chrome", nonce = ExtensionPairings.NewNonce() });
        var pairing = await ReceiveAsync(first);
        Assert.Equal("auth:pair", pairing.GetProperty("type").GetString());
        var pairingId = pairing.GetProperty("pairingId").GetString()!;
        var key = Convert.FromBase64String(pairing.GetProperty("key").GetString()!);
        Assert.Equal(32, key.Length);
        Assert.Equal("auth:ok", (await ReceiveAsync(first)).GetProperty("type").GetString());

        // Next time: the agent proves it knows the key first, then the extension.
        using var again = await OpenAsync(origin, _port);
        var nonce = ExtensionPairings.NewNonce();
        await SendAsync(again, new { type = "hello", version = "0.3.0", browser = "Chrome", nonce, pairingId });
        var challenge = await ReceiveAsync(again);
        Assert.Equal("auth:challenge", challenge.GetProperty("type").GetString());
        var agentNonce = challenge.GetProperty("nonce").GetString()!;
        Assert.Equal(ExtensionPairings.Proof(key, "agent", nonce, agentNonce), challenge.GetProperty("proof").GetString());
        await SendAsync(again, new { type = "auth:response", proof = ExtensionPairings.Proof(key, "extension", agentNonce, nonce) });
        Assert.Equal("auth:ok", (await ReceiveAsync(again)).GetProperty("type").GetString());
        Assert.True(await _bridge.StartCaptureAsync("cap-paired"));
        Assert.Equal("capture:start", (await ReceiveAsync(again)).GetProperty("type").GetString());
    }

    [Fact]
    public async Task Refuses_a_wrong_proof_and_a_pairing_it_never_issued()
    {
        const string origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
        using var paired = await OpenAsync(origin, _port);
        await SendAsync(paired, new { type = "hello", version = "0.3.0", browser = "Chrome", nonce = ExtensionPairings.NewNonce() });
        var pairingId = (await ReceiveAsync(paired)).GetProperty("pairingId").GetString()!;
        await ReceiveAsync(paired);
        paired.Abort();

        // Someone who knows the pairing id but not the key.
        using var guesser = await OpenAsync(origin, _port);
        await SendAsync(guesser, new { type = "hello", version = "0.3.0", browser = "Chrome", nonce = ExtensionPairings.NewNonce(), pairingId });
        Assert.Equal("auth:challenge", (await ReceiveAsync(guesser)).GetProperty("type").GetString());
        await SendAsync(guesser, new { type = "auth:response", proof = Convert.ToBase64String(new byte[32]) });
        await Assert.ThrowsAnyAsync<Exception>(async () => Assert.Equal("auth:ok", (await ReceiveAsync(guesser)).GetProperty("type").GetString()));
        Assert.False(_bridge.IsExtensionConnected);

        // An extension paired with another agent is told so (it then offers to pair again).
        using var stranger = await OpenAsync(origin, _port);
        await SendAsync(stranger, new { type = "hello", version = "0.3.0", browser = "Chrome", nonce = ExtensionPairings.NewNonce(), pairingId = "0123456789abcdef0123456789abcdef" });
        Assert.Equal("auth:unknown", (await ReceiveAsync(stranger)).GetProperty("type").GetString());
        Assert.False(_bridge.IsExtensionConnected);
    }

    [Fact]
    public async Task An_extension_from_before_pairing_still_connects()
    {
        using var old = await OpenAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop", _port);
        await SendAsync(old, new { type = "hello", version = "0.2.8", browser = "Chrome" });
        await WaitUntil(() => _bridge.IsExtensionConnected);
    }

    [Fact]
    public async Task Refuses_programs_the_peer_check_turns_down()
    {
        var port = FreePort();
        await using var bridge = new WebCaptureBridge(new AgentActivityLog(), NullLogger<WebCaptureBridge>.Instance, port, peers: new RefuseAll());
        Assert.True(bridge.Start());
        await Assert.ThrowsAnyAsync<Exception>(() => OpenAsync("chrome-extension://abcdefghijklmnopabcdefghijklmnop", port));
        Assert.False(bridge.IsExtensionConnected);
    }

    private sealed class RefuseAll : IBridgePeers
    {
        public string? Refusal(IPEndPoint remote, IPEndPoint local) => "not a browser";
    }

    [Fact]
    public async Task The_peer_check_finds_the_connecting_process_and_lets_only_browsers_in()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try
        {
            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, ((IPEndPoint)listener.LocalEndpoint).Port);
            using var accepted = await listener.AcceptTcpClientAsync();
            // This test process connected: found, in this session, and it is no browser.
            var refusal = new BrowserPeers().Refusal((IPEndPoint)accepted.Client.RemoteEndPoint!, (IPEndPoint)accepted.Client.LocalEndPoint!);
            Assert.NotNull(refusal);
            Assert.Contains($"process {Environment.ProcessId}", refusal);
            Assert.Contains("is not Chrome or Edge", refusal);
        }
        finally
        {
            listener.Stop();
        }
        var programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        Assert.True(BrowserPeers.IsBrowser(Path.Combine(programFiles, @"Google\Chrome\Application\chrome.exe")));
        Assert.True(BrowserPeers.IsBrowser(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe")));
        Assert.False(BrowserPeers.IsBrowser(@"C:\Temp\chrome.exe"));
        Assert.False(BrowserPeers.IsBrowser(Path.Combine(programFiles, @"Botream\python.exe")));
        Assert.False(BrowserPeers.IsBrowser(null));
    }

    [Fact]
    public void Keeps_the_pairings_encrypted_for_this_user()
    {
        var path = Path.Combine(Path.GetTempPath(), $"botream-pairings-{Guid.NewGuid():N}.dat");
        try
        {
            var (id, key) = new ExtensionPairings(path).Issue();
            Assert.DoesNotContain(Convert.ToBase64String(key), File.ReadAllText(path));
            Assert.Equal(key, new ExtensionPairings(path).KeyOf(id));
            Assert.Null(new ExtensionPairings(path).KeyOf("unknown"));
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public async Task Refuses_plain_http_requests()
    {
        using var http = new HttpClient();
        var response = await http.GetAsync($"http://127.0.0.1:{_port}/");
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
