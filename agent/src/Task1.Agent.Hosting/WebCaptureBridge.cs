using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Task1.Agent.Core.Models;

namespace Task1.Agent.Hosting;

/// <summary>What the Chrome extension reported for a capture (the element is passed through as JSON).</summary>
public sealed record WebCaptureResult(string CaptureId, string Status, JsonElement? Element, string? Message);

/// <summary>
/// Local WebSocket endpoint for the Task1 Chrome extension (ws://127.0.0.1:17311). Only loopback
/// connections from a browser extension origin are accepted, so web pages cannot talk to it.
/// Every browser with the extension (Chrome, Edge, several profiles) stays connected; a capture
/// is offered to all of them, the first pick wins and the others are cancelled.
/// </summary>
public sealed class WebCaptureBridge(AgentActivityLog activity, ILogger<WebCaptureBridge> logger, int port = WebCaptureBridge.Port) : IAsyncDisposable
{
    /// <summary>Must match AGENT_PORT in extension/src/shared/protocol.ts.</summary>
    public const int Port = 17311;

    private static readonly TimeSpan PingInterval = TimeSpan.FromSeconds(20);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly CancellationTokenSource _stop = new();
    private readonly object _gate = new();
    private readonly List<WebSocket> _extensions = [];
    private TcpListener? _listener;
    private string? _activeCaptureId;
    private EscapeKeyWatcher? _escape;

    /// <summary>Raised when the extension connects or disconnects.</summary>
    public event Action? Changed;

    /// <summary>Raised with the outcome of the capture started by <see cref="StartCaptureAsync"/>.</summary>
    public event Action<WebCaptureResult>? CaptureFinished;

    public bool IsRunning => _listener is not null;

    public bool IsExtensionConnected => OpenExtensions().Count > 0;

    private List<WebSocket> OpenExtensions()
    {
        lock (_gate) return _extensions.Where(socket => socket.State == WebSocketState.Open).ToList();
    }

    /// <summary>Starts listening; false when the port is taken (e.g. another agent instance).</summary>
    public bool Start()
    {
        if (_listener is not null) return true;
        var listener = new TcpListener(IPAddress.Loopback, port);
        try
        {
            listener.Start();
        }
        catch (SocketException exception)
        {
            logger.LogWarning(exception, "Web capture is unavailable: port {Port} is in use", port);
            activity.Add(ExecutionLogLevel.Warning, $"Web capture is unavailable: port {port} is already in use");
            return false;
        }
        _listener = listener;
        _ = Task.Run(() => AcceptLoopAsync(listener, _stop.Token));
        return true;
    }

    /// <summary>Offers the capture to every connected browser; true when at least one got it.</summary>
    public async Task<bool> StartCaptureAsync(string captureId)
    {
        _activeCaptureId = captureId;
        var sent = await BroadcastAsync(new { type = "capture:start", captureId });
        if (sent)
        {
            activity.Add(ExecutionLogLevel.Info, "Web capture started: click the element in the browser");
            WatchEscape(captureId);
        }
        else _activeCaptureId = null;
        return sent;
    }

    public async Task CancelCaptureAsync(string captureId)
    {
        if (_activeCaptureId != captureId) return;
        _activeCaptureId = null;
        StopWatchingEscape();
        await BroadcastAsync(new { type = "capture:cancel", captureId });
    }

    /// <summary>
    /// Esc cancels the capture wherever the keyboard focus is; the picker in the page only sees
    /// it when the page has the focus.
    /// </summary>
    private void WatchEscape(string captureId)
    {
        StopWatchingEscape();
        _escape = new EscapeKeyWatcher(() => _ = CancelWithEscapeAsync(captureId));
    }

    private void StopWatchingEscape() => Interlocked.Exchange(ref _escape, null)?.Dispose();

    private async Task CancelWithEscapeAsync(string captureId)
    {
        lock (_gate)
        {
            if (_activeCaptureId != captureId) return;
            _activeCaptureId = null;
        }
        StopWatchingEscape();
        activity.Add(ExecutionLogLevel.Info, "Web capture cancelled with Esc");
        await BroadcastAsync(new { type = "capture:cancel", captureId });
        CaptureFinished?.Invoke(new WebCaptureResult(captureId, "cancelled", null, "Cancelled with Esc"));
    }

    public async ValueTask DisposeAsync()
    {
        StopWatchingEscape();
        await _stop.CancelAsync();
        _listener?.Stop();
        foreach (var socket in OpenExtensions())
        {
            try
            {
                await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Agent exiting", CancellationToken.None);
            }
            catch (WebSocketException)
            {
                // Already gone.
            }
        }
        _sendLock.Dispose();
    }

    /// <summary>Sends to every open connection except <paramref name="except"/>; true when any send worked.</summary>
    private async Task<bool> BroadcastAsync(object message, WebSocket? except = null)
    {
        var sent = false;
        foreach (var socket in OpenExtensions().Where(socket => socket != except))
        {
            sent |= await SendAsync(message, socket);
        }
        return sent;
    }

    private async Task AcceptLoopAsync(TcpListener listener, CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await listener.AcceptTcpClientAsync(stop);
            }
            catch (Exception exception) when (exception is OperationCanceledException or ObjectDisposedException or SocketException)
            {
                return;
            }
            _ = Task.Run(() => ServeAsync(client, stop));
        }
    }

    private async Task ServeAsync(TcpClient client, CancellationToken stop)
    {
        using (client)
        {
            var stream = client.GetStream();
            WebSocket socket;
            try
            {
                var accepted = await HandshakeAsync(stream, stop);
                if (accepted is null) return;
                socket = accepted;
            }
            catch (Exception exception) when (exception is IOException or OperationCanceledException or FormatException)
            {
                return;
            }

            lock (_gate) _extensions.Add(socket);
            activity.Add(ExecutionLogLevel.Info, "Browser extension connected");
            Changed?.Invoke();
            // A browser that connects during a capture joins it.
            if (_activeCaptureId is { } running) await SendAsync(new { type = "capture:start", captureId = running }, socket);

            using var pingStop = CancellationTokenSource.CreateLinkedTokenSource(stop);
            var pings = PingAsync(socket, pingStop.Token);
            try
            {
                await ReceiveLoopAsync(socket, stop);
            }
            finally
            {
                await pingStop.CancelAsync();
                await pings;
                lock (_gate) _extensions.Remove(socket);
                activity.Add(ExecutionLogLevel.Warning, "Browser extension disconnected");
                // The capture fails only when no browser is left to pick in.
                if (!IsExtensionConnected && _activeCaptureId is { } captureId)
                {
                    _activeCaptureId = null;
                    StopWatchingEscape();
                    CaptureFinished?.Invoke(new WebCaptureResult(captureId, "failed", null, "The browser extension disconnected"));
                }
                Changed?.Invoke();
                socket.Dispose();
            }
        }
    }

    /// <summary>
    /// Minimal RFC 6455 server handshake. Refuses anything that is not a WebSocket upgrade from a
    /// browser extension (web pages send their own https:// origin, which cannot be forged).
    /// </summary>
    private static async Task<WebSocket?> HandshakeAsync(NetworkStream stream, CancellationToken stop)
    {
        var buffer = new byte[8192];
        var length = 0;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        while (true)
        {
            if (length == buffer.Length) return null;
            var read = await stream.ReadAsync(buffer.AsMemory(length), timeout.Token);
            if (read == 0) return null;
            length += read;
            if (Encoding.ASCII.GetString(buffer, 0, length).Contains("\r\n\r\n", StringComparison.Ordinal)) break;
        }

        var lines = Encoding.ASCII.GetString(buffer, 0, length).Split("\r\n");
        var headers = lines.Skip(1)
            .Select(line => line.Split(':', 2))
            .Where(parts => parts.Length == 2)
            .GroupBy(parts => parts[0].Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First()[1].Trim(), StringComparer.OrdinalIgnoreCase);

        var origin = headers.GetValueOrDefault("Origin") ?? string.Empty;
        var isUpgrade = lines[0].StartsWith("GET ", StringComparison.Ordinal)
            && headers.GetValueOrDefault("Upgrade")?.Equals("websocket", StringComparison.OrdinalIgnoreCase) == true
            && headers.ContainsKey("Sec-WebSocket-Key");
        if (!isUpgrade || !origin.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase))
        {
            await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"), stop);
            return null;
        }

        var acceptKey = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
        var response = $"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {acceptKey}\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(response), stop);
        return WebSocket.CreateFromStream(stream, new WebSocketCreationOptions { IsServer = true, KeepAliveInterval = TimeSpan.Zero });
    }

    private async Task ReceiveLoopAsync(WebSocket socket, CancellationToken stop)
    {
        var buffer = new byte[64 * 1024];
        while (socket.State == WebSocketState.Open && !stop.IsCancellationRequested)
        {
            using var message = new MemoryStream();
            WebSocketReceiveResult result;
            try
            {
                do
                {
                    result = await socket.ReceiveAsync(buffer, stop);
                    if (result.MessageType == WebSocketMessageType.Close) return;
                    message.Write(buffer, 0, result.Count);
                    if (message.Length > 16 * 1024 * 1024) return; // far beyond any legitimate message (a capture with its screenshot is well under)
                }
                while (!result.EndOfMessage);
            }
            catch (Exception exception) when (exception is WebSocketException or OperationCanceledException or IOException)
            {
                return;
            }
            await HandleAsync(message.ToArray(), socket);
        }
    }

    private async Task HandleAsync(byte[] data, WebSocket from)
    {
        JsonElement message;
        try
        {
            message = JsonSerializer.Deserialize<JsonElement>(data);
        }
        catch (JsonException)
        {
            return;
        }
        if (message.ValueKind != JsonValueKind.Object || !message.TryGetProperty("type", out var type)) return;

        switch (type.GetString())
        {
            case "hello":
                var version = message.TryGetProperty("version", out var v) ? v.GetString() : "?";
                logger.LogInformation("Chrome extension {Version} said hello", version);
                break;
            case "capture:result":
                var captureId = message.TryGetProperty("captureId", out var id) ? id.GetString() : null;
                // Browsers answer concurrently: only the first result for the active capture counts.
                lock (_gate)
                {
                    if (captureId is null || captureId != _activeCaptureId) return;
                    _activeCaptureId = null;
                }
                StopWatchingEscape();
                var status = message.TryGetProperty("status", out var s) ? s.GetString() ?? "failed" : "failed";
                JsonElement? element = message.TryGetProperty("element", out var e) ? e.Clone() : null;
                var text = message.TryGetProperty("message", out var m) ? m.GetString() : null;
                activity.Add(ExecutionLogLevel.Info, status == "captured" ? "Web element captured" : $"Web capture {status}{(text is null ? string.Empty : $": {text}")}");
                // The other browsers stop picking (without switching windows).
                await BroadcastAsync(new { type = "capture:cancel", captureId }, except: from);
                CaptureFinished?.Invoke(new WebCaptureResult(captureId, status, element, text));
                break;
        }
    }

    private async Task PingAsync(WebSocket socket, CancellationToken stop)
    {
        using var timer = new PeriodicTimer(PingInterval);
        try
        {
            // Application-level pings keep the extension's service worker alive.
            while (await timer.WaitForNextTickAsync(stop))
            {
                if (!await SendAsync(new { type = "ping" }, socket)) return;
            }
        }
        catch (OperationCanceledException)
        {
            // Connection closed.
        }
    }

    private async Task<bool> SendAsync(object message, WebSocket socket)
    {
        if (socket.State != WebSocketState.Open) return false;
        var bytes = JsonSerializer.SerializeToUtf8Bytes(message, Json);
        await _sendLock.WaitAsync();
        try
        {
            await socket.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, CancellationToken.None);
            return true;
        }
        catch (Exception exception) when (exception is WebSocketException or IOException or ObjectDisposedException)
        {
            return false;
        }
        finally
        {
            _sendLock.Release();
        }
    }
}
