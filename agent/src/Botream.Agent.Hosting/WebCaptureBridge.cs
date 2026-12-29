using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;

namespace Botream.Agent.Hosting;

/// <summary>
/// What the Chrome extension reported for a capture (the element, or a recording's steps, passed
/// through as JSON). <see cref="DesktopElement"/> is set instead of <see cref="Element"/> when the
/// user clicked the browser's own UI (<c>technology: auto</c>): a desktop element (capturedDesktopElementSchema).
/// </summary>
public sealed record WebCaptureResult(string CaptureId, string Status, JsonElement? Element, string? Message, JsonElement? Steps = null, object? DesktopElement = null);

/// <summary>
/// Local WebSocket endpoint for the Botream Chrome extension (ws://127.0.0.1:17311). Only loopback
/// connections from the Botream extension's origin are accepted (<see cref="ExtensionOrigins"/>),
/// so web pages and other extensions cannot talk to it; the connecting program must be Chrome or
/// Edge in this Windows session (<see cref="IBridgePeers"/>, against other users' programs on the
/// shared loopback port), and the extension must be paired with this agent (<see cref="ExtensionPairings"/>).
/// Every browser with the extension (Chrome, Edge, several profiles) stays connected; a capture
/// is offered to all of them, the first pick wins and the others are cancelled. Browsers tasks
/// opened have no extension: <see cref="IRobotBrowserPicker"/> shows the picker in them.
/// </summary>
public sealed class WebCaptureBridge(
    AgentActivityLog activity,
    ILogger<WebCaptureBridge> logger,
    int port = WebCaptureBridge.Port,
    IRobotBrowserPicker? robots = null,
    ICaptureCancelConfirmation? confirmCancel = null,
    IBridgePeers? peers = null,
    ExtensionPairings? pairings = null) : IAsyncDisposable
{
    /// <summary>How long a new connection may take to say hello and prove its pairing.</summary>
    private static readonly TimeSpan AuthTimeout = TimeSpan.FromSeconds(10);

    private readonly ExtensionPairings _pairings = pairings ?? new ExtensionPairings();

    /// <summary>Must match AGENT_PORT in extension/src/shared/protocol.ts.</summary>
    public const int Port = 17311;

    /// <summary>The extensions that may connect (see <see cref="ExtensionOrigins"/>); empty: any extension.</summary>
    public static IReadOnlySet<string> AllowedExtensionIds { get; set; } = ExtensionOrigins.FromRegistry();

    private static readonly TimeSpan PingInterval = TimeSpan.FromSeconds(20);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly CancellationTokenSource _stop = new();
    private readonly object _gate = new();
    private readonly List<WebSocket> _extensions = [];
    /// <summary>The browser program of each connection (chrome, msedge…), from its hello.</summary>
    private readonly Dictionary<WebSocket, string> _browsers = [];
    private TcpListener? _listener;
    private string? _activeCaptureId;
    /// <summary>The active capture is a recording (several steps, stopped by the user).</summary>
    private volatile bool _recording;
    private EscapeKeyWatcher? _escape;
    /// <summary>Closes the "Cancel the capture?" dialog shown after Esc (null: none is shown).</summary>
    private CancellationTokenSource? _confirming;
    /// <summary>The robot browsers show the picker for the active capture.</summary>
    private volatile bool _robotsArmed;

    /// <summary>Raised when the extension connects or disconnects.</summary>
    public event Action? Changed;

    /// <summary>
    /// Raised with the title of the browser tab the extension brought forward for the capture, so
    /// the agent can bring its window in front of the editor (Chrome alone may not get the focus).
    /// </summary>
    public event Action<string, string>? TabFocused;

    /// <summary>Raised with the outcome of the capture started by <see cref="StartCaptureAsync"/>.</summary>
    public event Action<WebCaptureResult>? CaptureFinished;

    public bool IsRunning => _listener is not null;

    public bool IsExtensionConnected => OpenExtensions().Count > 0;

    /// <summary>
    /// True when a connected extension runs in this browser program (e.g. chrome): it records the
    /// browser itself, so a desktop recording leaves that program out.
    /// </summary>
    public bool RecordsIn(string processName)
    {
        lock (_gate) return _browsers.Where(entry => entry.Key.State == WebSocketState.Open).Any(entry => entry.Value.Equals(processName, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>The browser program a user agent belongs to (Brave and other Chromium browsers report themselves as Chrome).</summary>
    public static string BrowserProcess(string? userAgent) =>
        userAgent is null ? "chrome" : userAgent.Contains("Edg/", StringComparison.Ordinal) ? "msedge" : userAgent.Contains("OPR/", StringComparison.Ordinal) ? "opera" : "chrome";

    /// <summary>A browser opened by a task is running (captures work there without the extension).</summary>
    public bool HasRobotBrowsers => robots?.HasOpenBrowsers == true;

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

    /// <summary>
    /// Offers the capture to every connected browser and to the browsers tasks opened; true when
    /// at least one got it. With <paramref name="focus"/> the page to pick in is shown: the one at
    /// <paramref name="url"/> (a task's browser first), else the last used.
    /// </summary>
    public async Task<bool> StartCaptureAsync(string captureId, bool focus = false, string? url = null, bool record = false)
    {
        _activeCaptureId = captureId;
        _recording = record;
        // A recording happens in the user's own browser (the extension); task browsers only pick elements.
        var robot = record ? RobotPickStart.None : await StartRobotsAsync(captureId, focus, url);
        // The extension shows a tab only when no task browser page was brought forward.
        var sent = await BroadcastAsync(new { type = "capture:start", captureId, focus = focus && robot.FocusedTitle is null, url, mode = record ? "record" : "pick" });
        if (robot.FocusedTitle is { } title) TabFocused?.Invoke(captureId, title);
        if (sent || robot.Armed)
        {
            activity.Add(ExecutionLogLevel.Info, record ? "Web recording started: work in the browser, then click Stop" : "Web capture started: click the element in the browser");
            // Esc ends a pick anywhere; a recording is stopped with its Stop button (pages use Esc themselves).
            if (!record) WatchEscape(captureId);
            return true;
        }
        _activeCaptureId = null;
        return false;
    }

    /// <summary>How long the browsers get to answer an extraction preview.</summary>
    private static readonly TimeSpan PreviewTimeout = TimeSpan.FromSeconds(15);

    /// <summary>Extraction previews waiting for the browsers' answers, by request id.</summary>
    private readonly Dictionary<string, PendingPreview> _previews = [];

    /// <summary>
    /// The Extract data wizard's live check: reads the items matching <paramref name="itemSelector"/>
    /// in the page at <paramref name="url"/> — in a browser a task opened (over DevTools) or in the
    /// user's browsers (through the extension, which picks the tab with that address). The answer
    /// for the ack: <c>{ count, rows, url, title }</c>, or <c>{ reason }</c>.
    /// </summary>
    public async Task<object> PreviewExtractAsync(string? url, string itemSelector, IReadOnlyList<WebExtractColumn> columns, int maxRows)
    {
        static object Reply(WebExtractPreviewResult result) => new { count = result.Count, rows = result.Rows, url = result.Url, title = result.Title };
        string? problem = null;
        if (robots is not null && robots.HasOpenBrowsers && url is not null)
        {
            try
            {
                if (await robots.PreviewExtractAsync(url, itemSelector, columns, maxRows, CancellationToken.None) is { } robot) return Reply(robot);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                problem = exception.Message.Split('\n')[0];
            }
        }
        if (IsExtensionConnected)
        {
            var answer = await PreviewInExtensionsAsync(url, itemSelector, columns, maxRows);
            if (answer.Result is { } found) return Reply(found);
            problem ??= answer.Problem;
        }
        else if (robots is not null && robots.HasOpenBrowsers)
        {
            try
            {
                // No extension to look in: the newest page of the task's browsers.
                if (await robots.PreviewExtractAsync(null, itemSelector, columns, maxRows, CancellationToken.None) is { } robot) return Reply(robot);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                problem ??= exception.Message.Split('\n')[0];
            }
        }
        return new
        {
            reason = problem ?? (IsExtensionConnected || HasRobotBrowsers
                ? "The page is not open in the browser any more"
                : "The Botream Chrome extension is not connected to this agent: keep Chrome open with the page"),
        };
    }

    private sealed record PreviewAnswer(WebExtractPreviewResult? Result, string? Problem);

    /// <summary>Asks every connected browser; the one that has the page itself (else the same site) answers.</summary>
    private async Task<PreviewAnswer> PreviewInExtensionsAsync(string? url, string itemSelector, IReadOnlyList<WebExtractColumn> columns, int maxRows)
    {
        var requestId = Guid.NewGuid().ToString("N");
        var sockets = OpenExtensions();
        var pending = new PendingPreview(sockets.Count);
        lock (_gate) _previews[requestId] = pending;
        try
        {
            var message = new
            {
                type = "extract:preview",
                requestId,
                url,
                item = itemSelector,
                columns = columns.Select(column => new { name = column.Name, path = column.Path, read = column.Read }),
                maxRows,
            };
            var sent = 0;
            foreach (var socket in sockets)
            {
                if (await SendAsync(message, socket)) sent++;
            }
            if (sent == 0) return new PreviewAnswer(null, "Could not reach the Chrome extension");
            pending.Expect(sent);
            await Task.WhenAny(pending.Done, Task.Delay(PreviewTimeout));
            return pending.Best();
        }
        finally
        {
            lock (_gate) _previews.Remove(requestId);
        }
    }

    /// <summary>The answers of the browsers to one preview request.</summary>
    private sealed class PendingPreview(int expected)
    {
        private readonly object _lock = new();
        private readonly List<(int Rank, WebExtractPreviewResult Result)> _found = [];
        private readonly List<string> _problems = [];
        private readonly TaskCompletionSource _done = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _expected = expected;
        private int _answers;

        public Task Done => _done.Task;

        public void Expect(int count)
        {
            lock (_lock)
            {
                _expected = count;
                if (_answers >= _expected) _done.TrySetResult();
            }
        }

        public void Add(int rank, WebExtractPreviewResult? result, string? problem)
        {
            lock (_lock)
            {
                if (result is not null) _found.Add((rank, result));
                else if (problem is not null) _problems.Add(problem);
                // The page itself was found: no need to wait for the other browsers.
                if (++_answers >= _expected || rank >= 2) _done.TrySetResult();
            }
        }

        public PreviewAnswer Best()
        {
            lock (_lock)
            {
                var best = _found.OrderByDescending(entry => entry.Rank).ThenByDescending(entry => entry.Result.Count).Select(entry => entry.Result).FirstOrDefault();
                return new PreviewAnswer(best, best is null ? _problems.FirstOrDefault() ?? "The browser did not answer in time" : null);
            }
        }
    }

    private void HandlePreviewResult(JsonElement message)
    {
        var requestId = message.TryGetProperty("requestId", out var id) ? id.GetString() : null;
        PendingPreview? pending;
        lock (_gate) pending = requestId is null ? null : _previews.GetValueOrDefault(requestId);
        if (pending is null) return;
        if (!(message.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True))
        {
            pending.Add(0, null, message.TryGetProperty("message", out var m) ? m.GetString() : null);
            return;
        }
        var rank = (message.TryGetProperty("match", out var match) ? match.GetString() : null) switch { "exact" => 2, "site" => 1, _ => 0 };
        var rows = message.TryGetProperty("rows", out var r) && r.ValueKind == JsonValueKind.Array
            ? r.EnumerateArray().Select(row => (IReadOnlyList<string>)(row.ValueKind == JsonValueKind.Array ? row.EnumerateArray().Select(cell => cell.ValueKind == JsonValueKind.String ? cell.GetString() ?? string.Empty : cell.ToString()).ToList() : [])).ToList()
            : [];
        var count = message.TryGetProperty("count", out var c) && c.TryGetInt32(out var number) ? number : rows.Count;
        string Text(string name) => message.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() ?? string.Empty : string.Empty;
        pending.Add(rank, new WebExtractPreviewResult(count, rows, Text("url"), Text("title")), null);
    }

    /// <summary>Stop clicked in the editor: the browser answers with the steps recorded so far.</summary>
    public async Task FinishRecordingAsync(string captureId)
    {
        if (_activeCaptureId != captureId) return;
        await BroadcastAsync(new { type = "capture:finish", captureId });
    }

    private async Task<RobotPickStart> StartRobotsAsync(string captureId, bool focus, string? url)
    {
        if (robots is null) return RobotPickStart.None;
        try
        {
            // Without a known address a task's browser is the likely target; with one, it is shown only when it matches
            // (unless no extension browser could show it).
            var start = await robots.StartAsync(url, focus, url is null || !IsExtensionConnected,
                pick => _ = FinishAsync(captureId, pick.Status, pick.Element, pick.Message, from: null), CancellationToken.None);
            _robotsArmed = start.Armed;
            return start;
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Could not show the element picker in the browsers tasks opened");
            activity.Add(ExecutionLogLevel.Warning, $"Web capture in browsers opened by tasks is unavailable: {exception.Message}");
            return RobotPickStart.None;
        }
    }

    private async Task StopRobotsAsync()
    {
        if (robots is null || !_robotsArmed) return;
        _robotsArmed = false;
        try
        {
            await robots.StopAsync();
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Could not remove the element picker from the browsers tasks opened");
        }
    }

    public async Task CancelCaptureAsync(string captureId)
    {
        lock (_gate)
        {
            if (_activeCaptureId != captureId) return;
            _activeCaptureId = null;
        }
        StopWatchingEscape();
        await BroadcastAsync(new { type = "capture:cancel", captureId });
        await StopRobotsAsync();
    }

    /// <summary>
    /// Ends the capture with an element of the browser's own UI (a dialog, the address bar) the
    /// agent captured with UI Automation, when it is still the active capture: the browsers' pickers
    /// are cancelled and <see cref="CaptureFinished"/> carries it as <see cref="WebCaptureResult.DesktopElement"/>.
    /// False when the capture had already ended (the first result wins).
    /// </summary>
    public Task<bool> FinishWithDesktopElementAsync(string captureId, object desktopElement) =>
        FinishAsync(captureId, "captured", null, null, from: null, desktopElement: desktopElement);

    /// <summary>
    /// Ends the active capture with the first result (browsers answer concurrently) and stops
    /// the picker everywhere else, without switching windows. False when the capture is not the active one.
    /// </summary>
    private async Task<bool> FinishAsync(string captureId, string status, JsonElement? element, string? message, WebSocket? from, JsonElement? steps = null, object? desktopElement = null)
    {
        lock (_gate)
        {
            if (captureId != _activeCaptureId) return false;
            _activeCaptureId = null;
        }
        StopWatchingEscape();
        activity.Add(ExecutionLogLevel.Info, status switch
        {
            "captured" when desktopElement is not null => "Browser window element captured",
            "captured" => "Web element captured",
            "recorded" => $"Web recording finished ({steps?.GetArrayLength() ?? 0} steps)",
            _ => $"Web capture {status}{(message is null ? string.Empty : $": {message}")}",
        });
        await BroadcastAsync(new { type = "capture:cancel", captureId }, except: from);
        await StopRobotsAsync();
        CaptureFinished?.Invoke(new WebCaptureResult(captureId, status, element, message, steps, desktopElement));
        return true;
    }

    /// <summary>
    /// Esc cancels the capture wherever the keyboard focus is; the picker in the page only sees
    /// it when the page has the focus.
    /// </summary>
    private void WatchEscape(string captureId)
    {
        StopWatchingEscape();
        _escape = new EscapeKeyWatcher(() => _ = HandleEscapeAsync(captureId));
    }

    private void StopWatchingEscape()
    {
        Interlocked.Exchange(ref _escape, null)?.Dispose();
        Interlocked.Exchange(ref _confirming, null)?.Cancel();
    }

    /// <summary>
    /// Esc during the capture: asks "Cancel the capture?" (when the host can ask) and cancels it
    /// once confirmed. Esc meanwhile reaches the dialog, where it means keep capturing; a pick
    /// made meanwhile ends the capture and closes the dialog.
    /// </summary>
    public async Task HandleEscapeAsync(string captureId)
    {
        if (captureId != _activeCaptureId) return;
        if (confirmCancel is null)
        {
            await CancelWithEscapeAsync(captureId);
            return;
        }
        var confirming = new CancellationTokenSource();
        if (Interlocked.CompareExchange(ref _confirming, confirming, null) is not null) return; // already asking
        var watcher = _escape;
        if (watcher is not null) watcher.PassThrough = true;
        bool confirmed;
        try
        {
            confirmed = await confirmCancel.ConfirmAsync(confirming.Token);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "Could not ask whether to cancel the capture");
            confirmed = true;
        }
        catch (OperationCanceledException)
        {
            confirmed = false;
        }
        finally
        {
            Interlocked.CompareExchange(ref _confirming, null, confirming);
            if (watcher is not null) watcher.PassThrough = false;
        }
        if (confirmed && !confirming.IsCancellationRequested) await CancelWithEscapeAsync(captureId);
    }

    private Task CancelWithEscapeAsync(string captureId) => FinishAsync(captureId, "cancelled", null, "Cancelled with Esc", from: null);

    public async ValueTask DisposeAsync()
    {
        StopWatchingEscape();
        await StopRobotsAsync();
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
            if (peers?.Refusal((IPEndPoint)client.Client.RemoteEndPoint!, (IPEndPoint)client.Client.LocalEndPoint!) is { } refusal)
            {
                logger.LogWarning("Refused a connection to the browser extension port: {Reason}", refusal);
                return;
            }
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
            if (!await AuthenticateAsync(socket, stop))
            {
                socket.Dispose();
                return;
            }

            lock (_gate) _extensions.Add(socket);
            activity.Add(ExecutionLogLevel.Info, "Browser extension connected");
            Changed?.Invoke();
            // A browser that connects during a capture joins it.
            if (_activeCaptureId is { } running) await SendAsync(new { type = "capture:start", captureId = running, mode = _recording ? "record" : "pick" }, socket);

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
                lock (_gate)
                {
                    _extensions.Remove(socket);
                    _browsers.Remove(socket);
                }
                activity.Add(ExecutionLogLevel.Warning, "Browser extension disconnected");
                // The capture fails only when no browser is left to pick in.
                if (!IsExtensionConnected && !_robotsArmed && _activeCaptureId is { } captureId)
                {
                    await FinishAsync(captureId, "failed", null, "The browser extension disconnected", from: null);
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
        if (!isUpgrade || !ExtensionOrigins.IsAllowed(origin, AllowedExtensionIds))
        {
            await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"), stop);
            return null;
        }

        var acceptKey = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
        var response = $"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {acceptKey}\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(response), stop);
        return WebSocket.CreateFromStream(stream, new WebSocketCreationOptions { IsServer = true, KeepAliveInterval = TimeSpan.Zero });
    }

    /// <summary>
    /// The extension's hello, then the pairing: a browser that has none gets one (<c>auth:pair</c>);
    /// one that has a pairing gets a challenge with the agent's proof (<c>auth:challenge</c>) and
    /// answers with its own (<c>auth:response</c>). A pairing this agent never issued is refused
    /// (<c>auth:unknown</c>): the extension then offers to pair again. <c>auth:ok</c> ends it.
    /// Extensions from before pairing (no nonce in their hello) are let in, as before.
    /// </summary>
    private async Task<bool> AuthenticateAsync(WebSocket socket, CancellationToken stop)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop);
        timeout.CancelAfter(AuthTimeout);
        try
        {
            if (await ReceiveOneAsync(socket, timeout.Token) is not { } hello || Text(hello, "type") != "hello") return false;
            lock (_gate) _browsers[socket] = BrowserProcess(Text(hello, "browser"));
            logger.LogInformation("Chrome extension {Version} said hello", Text(hello, "version") ?? "?");
            if (Text(hello, "nonce") is not { Length: > 0 and <= 100 } extensionNonce)
            {
                logger.LogWarning("An older Botream extension connected without pairing; it pairs once it is updated");
                return true;
            }
            if (Text(hello, "pairingId") is not { } pairingId)
            {
                var (id, newKey) = _pairings.Issue();
                await SendAsync(new { type = "auth:pair", pairingId = id, key = Convert.ToBase64String(newKey) }, socket);
                activity.Add(ExecutionLogLevel.Info, "Paired with the browser extension");
            }
            else
            {
                if (_pairings.KeyOf(pairingId) is not { } key)
                {
                    await SendAsync(new { type = "auth:unknown" }, socket);
                    activity.Add(ExecutionLogLevel.Warning, "A browser extension paired with another agent tried to connect; pair it again in its window");
                    return false;
                }
                var agentNonce = ExtensionPairings.NewNonce();
                await SendAsync(new { type = "auth:challenge", nonce = agentNonce, proof = ExtensionPairings.Proof(key, "agent", extensionNonce, agentNonce) }, socket);
                var response = await ReceiveOneAsync(socket, timeout.Token);
                if (response is not { } answer || Text(answer, "type") != "auth:response"
                    || !ExtensionPairings.Matches(ExtensionPairings.Proof(key, "extension", agentNonce, extensionNonce), Text(answer, "proof")))
                {
                    logger.LogWarning("A browser extension did not prove its pairing");
                    return false;
                }
            }
            await SendAsync(new { type = "auth:ok" }, socket);
            return true;
        }
        catch (Exception exception) when (exception is WebSocketException or OperationCanceledException or IOException or JsonException)
        {
            return false;
        }
    }

    private static string? Text(JsonElement message, string name) =>
        message.ValueKind == JsonValueKind.Object && message.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    /// <summary>One small message (the pairing steps), null when the connection closed.</summary>
    private static async Task<JsonElement?> ReceiveOneAsync(WebSocket socket, CancellationToken cancellationToken)
    {
        var buffer = new byte[16 * 1024];
        using var message = new MemoryStream();
        WebSocketReceiveResult result;
        do
        {
            result = await socket.ReceiveAsync(buffer, cancellationToken);
            if (result.MessageType == WebSocketMessageType.Close) return null;
            message.Write(buffer, 0, result.Count);
            if (message.Length > buffer.Length) return null;
        }
        while (!result.EndOfMessage);
        return JsonSerializer.Deserialize<JsonElement>(message.ToArray());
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
                var userAgent = message.TryGetProperty("browser", out var b) ? b.GetString() : null;
                lock (_gate) _browsers[from] = BrowserProcess(userAgent);
                logger.LogInformation("Chrome extension {Version} said hello", version);
                break;
            case "capture:focused":
                var focusedId = message.TryGetProperty("captureId", out var fid) ? fid.GetString() : null;
                var title = message.TryGetProperty("title", out var ft) ? ft.GetString() : null;
                if (focusedId is not null && focusedId == _activeCaptureId && !string.IsNullOrWhiteSpace(title)) TabFocused?.Invoke(focusedId, title);
                break;
            case "capture:result":
                var captureId = message.TryGetProperty("captureId", out var id) ? id.GetString() : null;
                if (captureId is null) return;
                var status = message.TryGetProperty("status", out var s) ? s.GetString() ?? "failed" : "failed";
                JsonElement? element = message.TryGetProperty("element", out var e) ? e.Clone() : null;
                JsonElement? steps = message.TryGetProperty("steps", out var st) && st.ValueKind == JsonValueKind.Array ? st.Clone() : null;
                var text = message.TryGetProperty("message", out var m) ? m.GetString() : null;
                await FinishAsync(captureId, status, element, text, from, steps);
                break;
            case "extract:preview:result":
                HandlePreviewResult(message);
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
