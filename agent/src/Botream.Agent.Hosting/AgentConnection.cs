using System.Reflection;
using Botream.Agent.Core.Interop;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using SocketIOClient;
using SocketIOClient.Common;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Models;

namespace Botream.Agent.Hosting;

public enum ConnectionState
{
    /// <summary>Not started, or settings are incomplete.</summary>
    Stopped,
    Connecting,
    Connected,
    /// <summary>Connected, but an administrator has not approved this agent yet: no task is sent to it.</summary>
    AwaitingApproval,
    /// <summary>Lost or unreachable; retrying with backoff.</summary>
    Disconnected,
    /// <summary>The server refused this agent (rejected, deactivated, wrong token); retrying slowly.</summary>
    Refused,
}

/// <summary>
/// Keeps the agent connected to the server's <c>/agents</c> namespace: reconnects with backoff
/// (see <see cref="ReconnectPolicy"/>), sends heartbeats and relays execution requests to the
/// <see cref="ExecutionHost"/>. All network work runs on background threads; <see cref="Changed"/>
/// is raised there and UI subscribers marshal to their dispatcher.
/// </summary>
public sealed class AgentConnection : IAgentChannel, IAsyncDisposable
{
    private static readonly TimeSpan HeartbeatInterval = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan AckTimeout = TimeSpan.FromSeconds(30);

    private readonly AgentSettingsStore _store;
    private readonly ExecutionHost _host;
    /// <summary>The folders, mailboxes and key combinations this agent watches for the server's triggers.</summary>
    private readonly Triggers.TriggerHost? _triggers;
    /// <summary>SAP GUI Scripting, for capturing the id of a SAP component in the editor.</summary>
    private readonly Botream.Agent.Core.Interfaces.ISapGui? _sap;
    private readonly WebCaptureBridge _webCapture;
    private readonly IDesktopElementPicker? _desktopPicker;
    private readonly IDesktopRecorder? _desktopRecorder;
    private readonly Botream.Agent.Core.Interfaces.IWebExplorerFactory? _explorers;
    /// <summary>The AI task generator's browser (one exploration at a time) and its session id.</summary>
    private (string Id, Botream.Agent.Core.Interfaces.IWebExplorer Explorer)? _exploration;
    private readonly SemaphoreSlim _explorationGate = new(1, 1);
    private readonly IPathPicker? _pathPicker;
    private readonly object _recordingGate = new();
    private RecordingSession? _recording;
    /// <summary>1 while a Windows file dialog is open for the editor (one at a time).</summary>
    private int _pathPickOpen;
    private readonly Botream.Agent.Core.Interfaces.IDesktopAutomationFactory? _desktop;
    private readonly AgentActivityLog _activity;
    private readonly object _pickGate = new();
    private DesktopPick? _desktopPick;

    /// <summary>Editor window to return to when the running web capture ends.</summary>
    private nint _webEditorWindow;

    private readonly object _browserUiGate = new();
    /// <summary>The web capture whose clicks on the browser's own UI are watched (<c>technology: auto</c>), and how to stop it.</summary>
    private (string CaptureId, CancellationTokenSource Cancel)? _browserUiWatch;

    /// <summary>The desktop capture in progress; <see cref="Replaced"/> when a newer capture took over.</summary>
    private sealed class DesktopPick(string captureId, CancellationTokenSource cancel)
    {
        public string CaptureId { get; } = captureId;

        public CancellationTokenSource Cancel { get; } = cancel;

        public bool Replaced { get; set; }
    }

    /// <summary>
    /// A recording in progress: the browser part (the extension, <see cref="Web"/>) and the desktop
    /// part (<see cref="Desktop"/>) end together, whichever Stop is clicked.
    /// </summary>
    private sealed class RecordingSession(string captureId, nint editorWindow)
    {
        public string CaptureId { get; } = captureId;

        /// <summary>The editor the recording was started from; it comes back to the front at the end.</summary>
        public nint EditorWindow { get; } = editorWindow;

        public volatile bool Web;

        public IDesktopRecording? Desktop { get; set; }

        private int _ended;

        /// <summary>True for the first caller only: the session ends once.</summary>
        public bool TryEnd() => Interlocked.Exchange(ref _ended, 1) == 0;
    }
    private readonly ILogger<AgentConnection> _logger;
    private readonly SemaphoreSlim _lifecycle = new(1, 1);
    private CancellationTokenSource? _stop;
    private Task _loop = Task.CompletedTask;
    private SocketIO? _client;
    /// <summary>The approval status the server last reported ("Pending", "Approved"); null for servers that never send it.</summary>
    private volatile string? _approval;
    private string? _announcedApproval;
    private readonly object _approvalGate = new();

    public AgentConnection(
        AgentSettingsStore store,
        ExecutionHost host,
        WebCaptureBridge webCapture,
        AgentActivityLog activity,
        ILogger<AgentConnection> logger,
        IDesktopElementPicker? desktopPicker = null,
        Botream.Agent.Core.Interfaces.IDesktopAutomationFactory? desktop = null,
        IPathPicker? pathPicker = null,
        IDesktopRecorder? desktopRecorder = null,
        Botream.Agent.Core.Interfaces.IWebExplorerFactory? explorers = null,
        Triggers.TriggerHost? triggers = null,
        Botream.Agent.Core.Interfaces.ISapGui? sap = null)
    {
        _sap = sap;
        _triggers = triggers;
        _explorers = explorers;
        _desktopRecorder = desktopRecorder;
        _pathPicker = pathPicker;
        _desktop = desktop;
        _store = store;
        _host = host;
        _webCapture = webCapture;
        _desktopPicker = desktopPicker;
        _activity = activity;
        _logger = logger;
        Settings = store.Load();
        // The tab the extension chose: bring its browser window in front of the editor, as for --window.
        webCapture.TabFocused += (captureId, title) => _ = BringWindowToFrontAsync(new Botream.Agent.Core.Interfaces.WindowQuery(null, title + "*"));
        webCapture.CaptureFinished += result =>
        {
            if (CurrentRecording(result.CaptureId) is { } session)
            {
                OnBrowserRecordingEnded(session, result);
                return;
            }
            // Whoever answered first, the browser UI watcher of this capture stops (its hook is removed).
            StopBrowserUiWatch(result.CaptureId);
            // The extension returns to the editor tab only in its own browser; the editor may be in another one.
            if (result.Status is "captured" or "cancelled") Foreground.Bring(Interlocked.Exchange(ref _webEditorWindow, 0));
            object payload = result.DesktopElement is { } desktopElement
                // An element of the browser's own UI (technology: auto), shaped as a desktop capture.
                ? new { captureId = result.CaptureId, status = result.Status, desktopElement, message = result.Message }
                : new
                {
                    captureId = result.CaptureId,
                    status = result.Status,
                    element = result.Element,
                    steps = result.Steps,
                    message = result.Message,
                };
            _ = EmitAsync(AgentEvents.CaptureWebResult, payload, CancellationToken.None);
        };
    }

    /// <summary>Raised (on a background thread) when <see cref="State"/> or <see cref="LastError"/> changes.</summary>
    public event Action? Changed;

    public AgentSettings Settings { get; private set; }

    public ConnectionState State { get; private set; } = ConnectionState.Stopped;

    /// <summary>Why the last attempt failed (for the UI), e.g. "Invalid agent credentials".</summary>
    public string? LastError { get; private set; }

    /// <summary>When the next connection attempt starts (null while connecting or connected).</summary>
    public DateTimeOffset? NextRetryAt { get; private set; }

    /// <summary>Failed attempts in a row since the last successful connection.</summary>
    public int FailedAttempts { get; private set; }

    public static string AgentVersion { get; } =
        typeof(AgentConnection).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "0.0.0";

    /// <summary>Starts (or restarts) the connection loop with the current settings.</summary>
    public async Task StartAsync()
    {
        await _lifecycle.WaitAsync();
        try
        {
            await StopCoreAsync();
            if (!Settings.IsComplete)
            {
                SetState(ConnectionState.Stopped, Settings.IdentityError ?? "Enter the server URL, agent name and registration token in Settings");
                return;
            }
            _stop = new CancellationTokenSource();
            _loop = Task.Run(() => RunAsync(_stop.Token));
        }
        finally
        {
            _lifecycle.Release();
        }
    }

    /// <summary>Saves new settings and reconnects with them.</summary>
    public async Task ApplySettingsAsync(AgentSettings settings)
    {
        _store.Save(settings);
        Settings = settings.Clone();
        _activity.Add(ExecutionLogLevel.Info, "Settings saved");
        await StartAsync();
    }

    /// <summary>
    /// Picks up settings changed by someone else (the installer, an administrator's settings
    /// window, <c>Botream.Agent.exe configure</c>). Reconnects only when the connection itself changes.
    /// </summary>
    /// <returns>True when the settings differed.</returns>
    public async Task<bool> ReloadSettingsAsync()
    {
        var loaded = _store.Load();
        var reconnect = !loaded.SameConnectionAs(Settings);
        var changed = reconnect || loaded.Unattended != Settings.Unattended || loaded.StartWithWindows != Settings.StartWithWindows;
        Settings = loaded;
        if (reconnect)
        {
            _activity.Add(ExecutionLogLevel.Info, "Settings were changed; reconnecting");
            await StartAsync();
        }
        return changed;
    }

    public async Task StopAsync()
    {
        await _lifecycle.WaitAsync();
        try
        {
            await StopCoreAsync();
            SetState(ConnectionState.Stopped, null);
        }
        finally
        {
            _lifecycle.Release();
        }
    }

    public async ValueTask DisposeAsync()
    {
        await StopAsync();
        await EndExplorationAsync(null);
        _lifecycle.Dispose();
    }

    public async Task<bool> EmitAsync(string eventName, object payload, CancellationToken cancellationToken)
    {
        var client = _client;
        if (client is not { Connected: true }) return false;
        var acknowledged = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            await client.EmitAsync(eventName, [payload], ack =>
            {
                acknowledged.TrySetResult(true);
                return Task.CompletedTask;
            }, cancellationToken);
            return await acknowledged.Task.WaitAsync(AckTimeout, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(exception, "Could not send {Event}", eventName);
            return false;
        }
    }

    /// <summary>
    /// <c>explore:start</c> (<c>{ sessionId, url }</c>: opens the browser) and <c>explore:act</c>
    /// (<c>{ sessionId, action }</c>) for the AI task generator: answers <c>{ ok, result }</c> with
    /// the explorer's JSON, or <c>{ ok: false, reason }</c>.
    /// </summary>
    private async Task<object> ExploreAsync(JsonElement request, bool start)
    {
        var sessionId = request.TryGetProperty("sessionId", out var id) ? id.GetString() : null;
        if (sessionId is null) return new { ok = false, reason = "No exploration id" };
        if (_explorers is null || _desktopPicker is null) return new { ok = false, reason = "Exploring needs the Botream Agent tray app (the Windows service has no desktop)" };
        await _explorationGate.WaitAsync();
        try
        {
            string json;
            if (start)
            {
                if (_host.Current is not null) return new { ok = false, reason = "The agent is running a task; try again when it is done" };
                if (_exploration is { } previous) await previous.Explorer.DisposeAsync();
                var explorer = _explorers.Create();
                _exploration = (sessionId, explorer);
                _activity.Add(ExecutionLogLevel.Info, "The AI task generator is exploring a web page in a browser here");
                var screenshot = request.TryGetProperty("screenshot", out var wanted) && wanted.ValueKind == JsonValueKind.True;
                json = await explorer.StartAsync(request.GetProperty("url").GetString() ?? "about:blank", screenshot, CancellationToken.None);
            }
            else
            {
                if (_exploration is not { } current || current.Id != sessionId) return new { ok = false, reason = "This exploration has ended on the agent" };
                json = await current.Explorer.ActAsync(request.GetProperty("action").GetRawText(), CancellationToken.None);
            }
            return new { ok = true, result = JsonDocument.Parse(json).RootElement };
        }
        catch (Exception exception)
        {
            _logger.LogWarning(exception, "Exploration step failed");
            return new { ok = false, reason = exception.Message.Split('\n')[0] };
        }
        finally
        {
            _explorationGate.Release();
        }
    }

    private async Task EndExplorationAsync(string? sessionId)
    {
        await _explorationGate.WaitAsync();
        try
        {
            if (_exploration is { } current && (sessionId is null || current.Id == sessionId))
            {
                _exploration = null;
                await current.Explorer.DisposeAsync();
            }
        }
        catch (Exception exception)
        {
            _logger.LogWarning(exception, "Closing the exploration browser failed");
        }
        finally
        {
            _explorationGate.Release();
        }
    }
    /// <summary>Emits an event and returns the server's acknowledgement payload; null when it failed.</summary>
    public async Task<JsonElement?> RequestAsync(string eventName, object payload, CancellationToken cancellationToken, TimeSpan? timeout = null)
    {
        var client = _client;
        if (client is not { Connected: true }) return null;
        var reply = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            await client.EmitAsync(eventName, [payload], ack =>
            {
                reply.TrySetResult(ack.GetValue<JsonElement>(0));
                return Task.CompletedTask;
            }, cancellationToken);
            return await reply.Task.WaitAsync(timeout ?? AckTimeout, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(exception, "Request {Event} failed", eventName);
            return null;
        }
    }

    private async Task StopCoreAsync()
    {
        if (_stop is null) return;
        await _stop.CancelAsync();
        try
        {
            await _loop;
        }
        catch (OperationCanceledException)
        {
            // Expected on stop.
        }
        _stop.Dispose();
        _stop = null;
    }

    private async Task RunAsync(CancellationToken stop)
    {
        var failures = 0;
        string? reportedRefusal = null;
        while (!stop.IsCancellationRequested)
        {
            var connected = false;
            try
            {
                connected = await ConnectAndServeAsync(stop);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                _logger.LogWarning(exception, "Connection attempt failed");
                SetState(ConnectionState.Disconnected, LastError ?? exception.Message);
            }

            // A lost connection is retried at once; failed attempts back off.
            failures = connected ? 1 : failures + 1;
            var refused = !connected && ReconnectPolicy.IsPermanentRefusal(LastError);
            var delay = refused
                ? ReconnectPolicy.RefusedDelay
                : ReconnectPolicy.DelayFor(failures) + TimeSpan.FromMilliseconds(Random.Shared.Next(0, 500));
            if (refused && LastError != reportedRefusal)
            {
                // Said once per reason, not on every retry.
                reportedRefusal = LastError;
                _activity.Add(ExecutionLogLevel.Error, $"The server refused this agent: {LastError}. {ReconnectPolicy.AdviceFor(LastError!)}");
            }
            else if (!refused)
            {
                reportedRefusal = null;
                _activity.Add(ExecutionLogLevel.Debug, $"Reconnecting in {delay.TotalSeconds:0} s (attempt {failures + 1})");
            }
            SetState(refused ? ConnectionState.Refused : ConnectionState.Disconnected, LastError, failures, DateTimeOffset.Now + delay);
            await Task.Delay(delay, stop);
        }
    }

    /// <summary>What the agent tells the server when it connects (the socket.io <c>auth</c> object).</summary>
    public static Dictionary<string, object?> HandshakeAuth(AgentSettings settings, bool canExplore)
    {
        var auth = new Dictionary<string, object?>
        {
            ["machineKey"] = settings.MachineKey,
            ["name"] = settings.AgentName,
            ["machineName"] = Environment.MachineName,
            ["osVersion"] = Environment.OSVersion.VersionString,
            ["agentVersion"] = AgentVersion,
            // "explore": the AI task generator can drive a browser here (needs a desktop: the tray app).
            ["capabilities"] = canExplore ? [.. AgentCapabilities.Always, "explore"] : AgentCapabilities.Always,
            // Wired network cards, so the server can wake this machine with Wake-on-LAN.
            ["wake"] = WakeOnLan.LocalTargets().Select(target => new { mac = target.Mac, broadcast = target.Broadcast }).ToArray(),
            // How this machine was installed: only unattended robots run
            // schedules and triggers; a workstation runs what task authors start by hand.
            ["unattended"] = settings.Unattended,
        };
        // The shared registration token until the server issued this agent its own secret (the
        // token is dropped then); after that the secret alone proves the agent.
        if (settings.RegistrationToken.Length > 0) auth["token"] = settings.RegistrationToken;
        if (settings.AgentSecret.Length > 0) auth["agentSecret"] = settings.AgentSecret;
        return auth;
    }

    /// <summary>
    /// <c>agent:secret</c>: the server issues this agent its own secret. It is saved before the
    /// acknowledgement, so the server only expects it once the agent can send it back. An installed
    /// agent hands it to the service, which keeps it where only SYSTEM and Administrators can read
    /// it; the registration token is dropped then.
    /// </summary>
    private async Task SaveAgentSecretAsync(IEventContext context)
    {
        var payload = context.GetValue<JsonElement>(0);
        var secret = payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty("secret", out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() ?? string.Empty : string.Empty;
        if (secret.Length is 0 or > 512)
        {
            await context.SendAckDataAsync([new { ok = false, reason = "No secret in the request" }]);
            return;
        }
        try
        {
            _store.SaveSecret(secret);
            Settings.AgentSecret = secret;
            Settings.RegistrationToken = string.Empty;
            _activity.Add(ExecutionLogLevel.Info, "The server issued this agent its own secret");
            // The server keeps the secret only once it reads `stored: true`.
            await context.SendAckDataAsync([new { ok = true, stored = true }]);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or TimeoutException or InvalidOperationException or System.Security.Cryptography.CryptographicException)
        {
            _logger.LogWarning(exception, "The agent secret could not be saved");
            await context.SendAckDataAsync([new { ok = false, reason = $"The agent could not save its secret: {exception.Message}" }]);
        }
    }

    /// <summary>One connection lifetime; true when it was established (resets the backoff).</summary>
    private async Task<bool> ConnectAndServeAsync(CancellationToken stop)
    {
        SetState(ConnectionState.Connecting, null);
        var settings = Settings;
        var uri = new Uri(settings.ServerUrl.TrimEnd('/') + "/agents");
        using var client = new SocketIO(uri, new SocketIOOptions
        {
            Reconnection = false, // this loop owns reconnection
            Transport = TransportProtocol.WebSocket,
            ConnectionTimeout = TimeSpan.FromSeconds(15),
            Auth = HandshakeAuth(settings, _explorers is not null && _desktopPicker is not null),
        });

        var closed = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        string? refusal = null;
        _approval = null;
        // Sent right after connecting and whenever an administrator approves the agent.
        client.On(AgentEvents.Approval, context =>
        {
            _approval = context.GetValue<JsonElement>(0).GetProperty("status").GetString();
            if (_client is not null) ApplyApproval();
            return Task.CompletedTask;
        });
        client.On(AgentEvents.Secret, SaveAgentSecretAsync);
        client.OnDisconnected += (_, reason) => closed.TrySetResult(reason);
        client.OnError += (_, message) =>
        {
            refusal = message;
            closed.TrySetResult(message);
        };
        client.On(AgentEvents.Execute, async context =>
        {
            // $System.AgentName$ of the run.
            _host.AgentName = Settings.AgentName;
            var accepted = _host.TryStart(context.GetValue<JsonElement>(0), this);
            await context.SendAckDataAsync([new { accepted }]);
        });
        // Sleeping machines of this network the server wants awake (it cannot reach them itself).
        client.On(AgentEvents.Wake, async context =>
        {
            var targets = new List<WakeTarget>();
            if (context.GetValue<JsonElement>(0).TryGetProperty("targets", out var list) && list.ValueKind == JsonValueKind.Array)
            {
                foreach (var entry in list.EnumerateArray())
                {
                    if (entry.TryGetProperty("mac", out var mac) && entry.TryGetProperty("broadcast", out var broadcast))
                        targets.Add(new WakeTarget(mac.GetString() ?? string.Empty, broadcast.GetString() ?? string.Empty));
                }
            }
            var sent = await WakeOnLan.SendAsync(targets.Take(64));
            if (sent > 0) _activity.Add(ExecutionLogLevel.Info, $"Woke {sent} machine(s) of this network for the server (Wake-on-LAN)");
        });
        client.On(AgentEvents.Cancel, async context =>
        {
            var executionId = context.GetValue<JsonElement>(0).GetProperty("executionId").GetString() ?? string.Empty;
            var accepted = _host.Cancel(executionId);
            if (accepted) _activity.Add(ExecutionLogLevel.Warning, $"Cancel requested for execution {executionId}");
            await context.SendAckDataAsync([new { accepted }]);
        });
        client.On(Triggers.ServerTriggerServer.SyncEvent, async context =>
        {
            var accepted = _triggers is not null;
            if (_triggers is not null) _triggers.Apply(Triggers.TriggerHost.Parse(context.GetValue<JsonElement>(0)));
            await context.SendAckDataAsync([new { accepted }]);
            // Connected again: events that happened meanwhile go out now.
            if (_triggers is not null) _ = _triggers.FlushAsync();
        });
        client.On(AgentEvents.Pause, async context =>
        {
            var accepted = _host.SetPausedFromServer(context.GetValue<JsonElement>(0), paused: true);
            await context.SendAckDataAsync([new { accepted }]);
        });
        client.On(AgentEvents.Resume, async context =>
        {
            var accepted = _host.SetPausedFromServer(context.GetValue<JsonElement>(0), paused: false);
            await context.SendAckDataAsync([new { accepted }]);
        });
        client.On(AgentEvents.Debug, async context =>
        {
            var payload = context.GetValue<JsonElement>(0);
            if (payload.TryGetProperty("run", out _))
            {
                var result = await _host.RunWhilePausedAsync(payload);
                await context.SendAckDataAsync([new { accepted = result.Ok, ok = result.Ok, error = result.Error, commands = result.Commands }]);
                return;
            }
            var accepted = _host.Debug(payload);
            await context.SendAckDataAsync([new { accepted }]);
        });

        client.On(AgentEvents.CaptureWebStart, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var captureId = request.GetProperty("captureId").GetString() ?? string.Empty;
            // The window in front is the editor the user clicked Capture in; the pick returns to it.
            _webEditorWindow = Foreground.Current();
            await BringCaptureWindowToFrontAsync(request);
            var reason = !_webCapture.IsRunning
                ? "Web capture needs the Botream Agent tray app on the computer where Chrome runs"
                : !_webCapture.IsExtensionConnected && !_webCapture.HasRobotBrowsers
                    ? "The Botream Chrome extension is not connected to this agent. Install it and keep Chrome open, or open the page with a browser command first"
                    : null;
            // Without --window the browser shows the page to pick in (the --browser page's tab, else the last used one).
            var focus = CaptureWindowQuery(request) is null;
            var url = request.TryGetProperty("browserUrl", out var browserUrl) && browserUrl.ValueKind == JsonValueKind.String ? browserUrl.GetString() : null;
            var record = request.TryGetProperty("mode", out var mode) && mode.ValueKind == JsonValueKind.String && mode.GetString() == "record";
            // "technology": "auto" also captures clicks on the browser's own UI (dialogs, address bar) as desktop elements.
            var browserUi = !record && request.TryGetProperty("technology", out var webTechnology) && webTechnology.ValueKind == JsonValueKind.String && webTechnology.GetString() == "auto";
            // A new capture replaces the previous one, and its watcher with it.
            StopBrowserUiWatch(null);
            if (record) reason = await StartRecordingAsync(captureId, url);
            else if (reason is null && !await _webCapture.StartCaptureAsync(captureId, focus, url)) reason = "Could not reach the Chrome extension";
            // Not while a task runs: its own clicks on the browser must reach it.
            if (browserUi && reason is null && _host.Current is null) StartBrowserUiWatch(captureId);
            await context.SendAckDataAsync([new { accepted = reason is null, reason }]);
        });
        client.On(AgentEvents.CaptureRecordFinish, async context =>
        {
            var captureId = context.GetValue<JsonElement>(0).GetProperty("captureId").GetString() ?? string.Empty;
            await FinishRecordingAsync(captureId);
        });
        client.On(AgentEvents.CaptureDesktopStart, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var captureId = request.GetProperty("captureId").GetString() ?? string.Empty;
            // The window in front is the editor the user clicked Capture in; the pick returns to it.
            var editorWindow = Foreground.Current();
            if (_desktopPicker is not null && _host.Current is null) await BringCaptureWindowToFrontAsync(request);
            // "technology": auto (also when absent or unknown), uia3 or uia2.
            var technologyText = request.TryGetProperty("technology", out var technologyValue) && technologyValue.ValueKind == JsonValueKind.String ? technologyValue.GetString() : null;
            var technology = Botream.Agent.Core.Interfaces.DesktopTechnologies.TryParse(technologyText, out var parsed) ? parsed : Botream.Agent.Core.Interfaces.DesktopTechnology.Auto;
            var reason = StartDesktopPick(captureId, editorWindow, technology);
            await context.SendAckDataAsync([new { accepted = reason is null, reason }]);
        });
        client.On(AgentEvents.CaptureRegionStart, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var captureId = request.GetProperty("captureId").GetString() ?? string.Empty;
            var editorWindow = Foreground.Current();
            if (_desktopPicker is not null && _host.Current is null) await BringCaptureWindowToFrontAsync(request);
            var reason = StartRegionPick(captureId, editorWindow, request);
            await context.SendAckDataAsync([new { accepted = reason is null, reason }]);
        });
        // Desktop element and screen area picks share one slot, so one cancel handler serves both.
        Task CancelPick(SocketIOClient.IEventContext context)
        {
            var captureId = context.GetValue<JsonElement>(0).GetProperty("captureId").GetString();
            lock (_pickGate)
            {
                if (_desktopPick is { } pick && pick.CaptureId == captureId) pick.Cancel.Cancel();
            }
            return Task.CompletedTask;
        }
        client.On(AgentEvents.CaptureDesktopCancel, CancelPick);
        client.On(AgentEvents.CaptureRegionCancel, CancelPick);
        client.On(AgentEvents.ExploreStart, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var reply = await ExploreAsync(request, start: true);
            await context.SendAckDataAsync([reply]);
        });
        client.On(AgentEvents.ExploreAct, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var reply = await ExploreAsync(request, start: false);
            await context.SendAckDataAsync([reply]);
        });
        client.On(AgentEvents.ExploreEnd, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            await EndExplorationAsync(request.TryGetProperty("sessionId", out var id) ? id.GetString() : null);
            await context.SendAckDataAsync([new { ok = true }]);
        });
        client.On(AgentEvents.WindowsList, async context =>
        {
            object reply;
            if (_desktopPicker is null || _desktop is null)
            {
                reply = new { reason = "Listing windows needs the Botream Agent tray app (the Windows service has no desktop)" };
            }
            else
            {
                using var desktop = _desktop.Create();
                var ownProcess = Environment.ProcessId;
                var windows = (await desktop.ListWindowsAsync(CancellationToken.None))
                    .Where(window => window.ProcessId != ownProcess && !string.IsNullOrWhiteSpace(window.Title))
                    .Select(window => new
                    {
                        title = window.Title,
                        // Store apps run in ApplicationFrameHost: its path would match every store app.
                        path = window.Path is { } path && !path.EndsWith("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase) ? path : null,
                        processName = window.Path is null ? string.Empty : Path.GetFileNameWithoutExtension(window.Path),
                    })
                    .DistinctBy(window => (window.title, window.path))
                    .OrderBy(window => window.title, StringComparer.CurrentCultureIgnoreCase)
                    .ToList();
                reply = new { windows };
            }
            await context.SendAckDataAsync([reply]);
        });
        client.On(AgentEvents.FilesList, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var path = request.TryGetProperty("path", out var pathValue) ? pathValue.GetString() : null;
            var foldersOnly = request.TryGetProperty("type", out var typeValue) && typeValue.GetString() == "folder";
            object reply;
            try
            {
                var listing = FileBrowser.List(path, foldersOnly);
                reply = new
                {
                    path = listing.Path,
                    parent = listing.Parent,
                    truncated = listing.Truncated,
                    entries = listing.Entries.Select(entry => new { name = entry.Name, path = entry.Path, kind = entry.Kind, size = entry.Size, modified = entry.Modified }),
                };
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException or System.Security.SecurityException)
            {
                reply = new { reason = exception is UnauthorizedAccessException ? $"Access denied: {path}" : exception.Message };
            }
            await context.SendAckDataAsync([reply]);
        });
        client.On(AgentEvents.PathPick, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            object reply;
            if (_pathPicker is null)
            {
                reply = new { reason = "The Windows file dialog needs the Botream Agent tray app (the Windows service has no desktop)" };
            }
            else if (Interlocked.CompareExchange(ref _pathPickOpen, 1, 0) != 0)
            {
                reply = new { reason = "A file dialog is already open on the agent machine" };
            }
            else
            {
                // The window in front is the editor the user clicked Browse in; the dialog returns to it.
                var editorWindow = Foreground.Current();
                try
                {
                    var pick = new PathPickRequest(
                        Folder: request.TryGetProperty("type", out var type) && type.GetString() == "folder",
                        NewFile: request.TryGetProperty("newFile", out var newFile) && newFile.ValueKind == JsonValueKind.True,
                        InitialPath: request.TryGetProperty("initialPath", out var initial) && initial.ValueKind == JsonValueKind.String ? initial.GetString() : null);
                    reply = new { path = await _pathPicker.PickAsync(pick, stop) };
                }
                catch (Exception exception) when (exception is not OperationCanceledException)
                {
                    _logger.LogWarning(exception, "The file dialog failed");
                    reply = new { reason = $"The file dialog could not be shown: {exception.Message}" };
                }
                finally
                {
                    Interlocked.Exchange(ref _pathPickOpen, 0);
                    Foreground.Bring(editorWindow);
                }
            }
            await context.SendAckDataAsync([reply]);
        });
        client.On(AgentEvents.CaptureWebPreview, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            object reply;
            if (!_webCapture.IsRunning)
            {
                reply = new { reason = "The live preview needs the Botream Agent tray app on the computer where Chrome runs" };
            }
            else
            {
                string? Text(JsonElement source, string name) => source.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
                var columns = request.TryGetProperty("columns", out var list) && list.ValueKind == JsonValueKind.Array
                    ? list.EnumerateArray().Select(column => new Botream.Agent.Core.Interfaces.WebExtractColumn(Text(column, "name") ?? string.Empty, Text(column, "path") ?? ".", Text(column, "read") ?? "text")).ToList()
                    : [];
                var maxRows = request.TryGetProperty("maxRows", out var max) && max.TryGetInt32(out var rows) ? rows : 5;
                var item = Text(request, "item");
                reply = string.IsNullOrWhiteSpace(item)
                    ? new { reason = "No item selector to check" }
                    : await _webCapture.PreviewExtractAsync(Text(request, "url"), item, columns, maxRows);
            }
            await context.SendAckDataAsync([reply]);
        });
        client.On(AgentEvents.CaptureWebCancel, async context =>
        {
            var captureId = context.GetValue<JsonElement>(0).GetProperty("captureId").GetString() ?? string.Empty;
            if (CurrentRecording(captureId) is { } session && session.TryEnd()) await EndRecordingAsync(session);
            StopBrowserUiWatch(captureId);
            await _webCapture.CancelCaptureAsync(captureId);
        });

        try
        {
            await client.ConnectAsync(stop);
        }
        catch (Exception exception) when (exception is not OperationCanceledException || !stop.IsCancellationRequested)
        {
            SetState(ConnectionState.Disconnected, Describe(refusal ?? exception.Message, settings));
            _activity.Add(ExecutionLogLevel.Warning, $"Cannot connect to {settings.ServerUrl}: {LastError}");
            return false;
        }
        if (!client.Connected)
        {
            SetState(ConnectionState.Disconnected, Describe(refusal ?? "The server refused the connection", settings));
            return false;
        }

        _client = client;
        _activity.Add(ExecutionLogLevel.Info, $"Connected to {settings.ServerUrl} as '{settings.AgentName}'");
        ApplyApproval();
        using var heartbeatStop = CancellationTokenSource.CreateLinkedTokenSource(stop);
        var heartbeats = HeartbeatAsync(heartbeatStop.Token);
        try
        {
            var reason = await closed.Task.WaitAsync(stop);
            SetState(ConnectionState.Disconnected, $"Connection lost ({reason})");
            _activity.Add(ExecutionLogLevel.Warning, $"Disconnected from server: {reason}");
        }
        finally
        {
            _client = null;
            // No one is left to send a browser UI capture to.
            StopBrowserUiWatch(null);
            await heartbeatStop.CancelAsync();
            await heartbeats;
            // The server fails executions of a disconnected agent, so finishing them is pointless.
            await _host.CancelAllAsync("the connection to the server was lost");
            if (client.Connected) await client.DisconnectAsync(CancellationToken.None);
        }
        return true;
    }

    /// <summary>
    /// Brings the window of the command's --window variable (sent as <c>window: { title, path }</c>)
    /// to the front, so the user can capture in it right away. Best effort: when the window is not
    /// open the capture still starts and the user switches by hand.
    /// </summary>
    private async Task BringCaptureWindowToFrontAsync(JsonElement request)
    {
        if (CaptureWindowQuery(request) is { } query) await BringWindowToFrontAsync(query);
    }

    private async Task BringWindowToFrontAsync(Botream.Agent.Core.Interfaces.WindowQuery query)
    {
        if (_desktop is null) return;
        try
        {
            using var desktop = _desktop.Create();
            await desktop.WindowActionAsync(query, Botream.Agent.Core.Interfaces.WindowAction.Activate, TimeSpan.FromSeconds(2), CancellationToken.None);
        }
        catch (Exception exception)
        {
            _activity.Add(ExecutionLogLevel.Warning, $"Could not bring {query} to the front: {exception.Message}");
        }
    }

    /// <summary>The command's --window a capture request names (<c>window: { title, path }</c>), or null.</summary>
    private static Botream.Agent.Core.Interfaces.WindowQuery? CaptureWindowQuery(JsonElement request)
    {
        if (!request.TryGetProperty("window", out var window) || window.ValueKind != JsonValueKind.Object) return null;
        static string? Part(JsonElement element, string name) =>
            element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String && value.GetString() is { Length: > 0 } text ? text : null;
        var query = new Botream.Agent.Core.Interfaces.WindowQuery(Part(window, "path"), Part(window, "title"));
        return query.Path is null && query.Title is null ? null : query;
    }

    /// <summary>How long the browser gets to answer Stop with its steps before the recording ends without them.</summary>
    private static readonly TimeSpan BrowserStepsTimeout = TimeSpan.FromSeconds(5);

    private RecordingSession? CurrentRecording(string captureId)
    {
        lock (_recordingGate) return _recording is { } session && session.CaptureId == captureId ? session : null;
    }

    /// <summary>
    /// Starts a recording: in the browser through the extension (when one is connected) and on the
    /// desktop through the tray app's recorder (when there is one and no task runs). Returns why
    /// it cannot start, or null.
    /// </summary>
    private async Task<string?> StartRecordingAsync(string captureId, string? url)
    {
        var desktop = _desktopRecorder is not null && _host.Current is null;
        var web = _webCapture.IsRunning && _webCapture.IsExtensionConnected;
        if (!desktop && !web)
        {
            return _desktopRecorder is null
                ? "Recording needs the Botream Agent tray app on this computer (the Windows service has no desktop)"
                : "The agent is running a task; try again when it has finished";
        }

        RecordingSession? previous;
        var session = new RecordingSession(captureId, _webEditorWindow);
        lock (_recordingGate)
        {
            previous = _recording;
            _recording = session;
        }
        if (previous is not null && previous.TryEnd()) await EndRecordingAsync(previous, "A new recording was started");

        // The user chooses where to work: the editor stays in front.
        if (web) web = await _webCapture.StartCaptureAsync(captureId, focus: false, url, record: true);
        if (desktop)
        {
            try
            {
                var recording = _desktopRecorder!.Start(_webCapture.RecordsIn, session.EditorWindow);
                recording.StopRequested += () => _ = FinishRecordingAsync(captureId);
                session.Desktop = recording;
            }
            catch (Exception exception)
            {
                _logger.LogError(exception, "The desktop recorder could not start");
                _activity.Add(ExecutionLogLevel.Warning, $"Desktop recording is unavailable: {exception.Message}");
            }
        }
        session.Web = web;
        if (!web && session.Desktop is null)
        {
            lock (_recordingGate)
            {
                if (_recording == session) _recording = null;
            }
            return "Could not start the recording";
        }
        var where = web && session.Desktop is not null ? "in the browser and on the desktop" : web ? "in the browser" : "on the desktop";
        _activity.Add(ExecutionLogLevel.Info, $"Recording started {where}: do the steps, then click Stop");
        return null;
    }

    /// <summary>
    /// Stop (in the editor or on the desktop bar): the browser answers with its steps first, which
    /// ends the recording; without a browser part it ends right away.
    /// </summary>
    private async Task FinishRecordingAsync(string captureId)
    {
        if (CurrentRecording(captureId) is not { } session) return;
        if (!session.Web)
        {
            await CompleteRecordingAsync(session, null);
            return;
        }
        await _webCapture.FinishRecordingAsync(captureId);
        // A browser that does not answer (closed meanwhile) must not keep the recording open.
        _ = Task.Delay(BrowserStepsTimeout).ContinueWith(_ => CompleteRecordingAsync(session, null), TaskScheduler.Default);
    }

    /// <summary>The extension ended its part: with the steps (Stop anywhere), or cancelled / failed.</summary>
    private void OnBrowserRecordingEnded(RecordingSession session, WebCaptureResult result)
    {
        if (result.Status == "recorded")
        {
            _ = CompleteRecordingAsync(session, result.Steps);
        }
        else if (result.Status == "failed" && session.Desktop is not null)
        {
            // The browser is gone (closed, extension reloaded): the desktop part goes on.
            session.Web = false;
            _activity.Add(ExecutionLogLevel.Warning, $"The browser part of the recording ended{(result.Message is null ? string.Empty : $": {result.Message}")}; the desktop recording goes on");
        }
        else if (session.TryEnd())
        {
            _ = Task.Run(async () =>
            {
                await EndRecordingAsync(session);
                await EmitAsync(AgentEvents.CaptureWebResult, new { captureId = session.CaptureId, status = result.Status, message = result.Message }, CancellationToken.None);
            });
        }
    }

    /// <summary>Ends the recording and sends the browser and desktop steps together (the server puts them in order).</summary>
    private async Task CompleteRecordingAsync(RecordingSession session, JsonElement? browserSteps)
    {
        if (!session.TryEnd()) return;
        var desktopSteps = await EndRecordingAsync(session);
        var steps = new List<object>();
        if (browserSteps is { ValueKind: JsonValueKind.Array } browser) steps.AddRange(browser.EnumerateArray().Select(step => (object)step.Clone()));
        steps.AddRange(desktopSteps.Select(step => (object)step.ToPayload()));
        if (steps.Count > MaxRecordedSteps)
        {
            _activity.Add(ExecutionLogLevel.Warning, $"The recording has {steps.Count} steps; the first {MaxRecordedSteps} are kept");
            steps = steps.Take(MaxRecordedSteps).ToList();
        }
        if (WithoutPicturesToFit(steps) is > 0 and var dropped)
        {
            _activity.Add(ExecutionLogLevel.Warning, $"The recording is large; {dropped} steps are sent without their screenshot");
        }
        Foreground.Bring(session.EditorWindow);
        _activity.Add(ExecutionLogLevel.Info, $"Recording finished ({steps.Count} steps)");
        await EmitAsync(AgentEvents.CaptureWebResult, new { captureId = session.CaptureId, status = "recorded", steps }, CancellationToken.None);
    }

    /// <summary>Must match MAX_RECORDED_STEPS in @botream/shared.</summary>
    private const int MaxRecordedSteps = 2000;

    /// <summary>The server takes one message of at most 16 MB (Socket.io maxHttpBufferSize); some room is left.</summary>
    public const int MaxRecordingBytes = 15 * 1024 * 1024;

    /// <summary>
    /// Leaves the screenshots out of the last steps until the recording fits in one message to the
    /// server (the steps themselves are kept). Returns how many steps lost their picture.
    /// </summary>
    public static int WithoutPicturesToFit(List<object> steps, int maxBytes = MaxRecordingBytes)
    {
        var sizes = steps.Select(step => (long)JsonSerializer.SerializeToUtf8Bytes(step).Length).ToList();
        var total = sizes.Sum();
        var dropped = 0;
        for (var i = steps.Count - 1; i >= 0 && total > maxBytes; i--)
        {
            object? without = steps[i] switch
            {
                Dictionary<string, object?> step when step.ContainsKey("screenshot") => step.Where(entry => entry.Key != "screenshot").ToDictionary(entry => entry.Key, entry => entry.Value),
                JsonElement { ValueKind: JsonValueKind.Object } step when step.TryGetProperty("screenshot", out _) =>
                    JsonSerializer.SerializeToElement(step.EnumerateObject().Where(property => property.Name != "screenshot").ToDictionary(property => property.Name, property => property.Value)),
                _ => null,
            };
            if (without is null) continue;
            var size = JsonSerializer.SerializeToUtf8Bytes(without).Length;
            total -= sizes[i] - size;
            steps[i] = without;
            dropped++;
        }
        return dropped;
    }

    /// <summary>Stops the desktop part (its steps are returned) and forgets the session.</summary>
    private async Task<IReadOnlyList<DesktopRecordedStep>> EndRecordingAsync(RecordingSession session, string? reason = null)
    {
        lock (_recordingGate)
        {
            if (_recording == session) _recording = null;
        }
        if (reason is not null) await _webCapture.CancelCaptureAsync(session.CaptureId);
        if (session.Desktop is not { } desktop) return [];
        try
        {
            return await desktop.StopAsync();
        }
        catch (Exception exception)
        {
            _logger.LogError(exception, "The desktop recording could not be stopped cleanly");
            return [];
        }
        finally
        {
            await desktop.DisposeAsync();
        }
    }

    /// <summary>What a pick produced: the status, the captured value (sent under <see cref="Field"/>) and a message.</summary>
    private sealed record PickOutcome(string Status, string Field, object? Value, string? Message);

    /// <summary>
    /// Starts a desktop pick (an element, or an area of the screen) in the background; returns why
    /// it cannot, or null. A pick still in progress (e.g. left open in another editor tab) is
    /// replaced, as web captures are. After a pick, or a cancel in the picker,
    /// <paramref name="editorWindow"/> comes back to the front. The outcome goes to <paramref name="resultEvent"/>.
    /// </summary>
    private string? StartPick(string captureId, nint editorWindow, string what, string resultEvent, Func<CancellationToken, Task<PickOutcome>> run)
    {
        if (_desktopPicker is null) return "Desktop capture needs the Botream Agent tray app (the Windows service has no desktop)";
        if (_host.Current is not null) return "The agent is running a task; try again when it has finished";
        var cancel = new CancellationTokenSource(TimeSpan.FromMinutes(3));
        var pick = new DesktopPick(captureId, cancel);
        lock (_pickGate)
        {
            if (_desktopPick is { } previous)
            {
                // Not back to the editor: this capture has just brought its window to the front.
                previous.Replaced = true;
                previous.Cancel.Cancel();
            }
            _desktopPick = pick;
        }
        _activity.Add(ExecutionLogLevel.Info, $"{what} capture started");
        _ = Task.Run(async () =>
        {
            PickOutcome result;
            try
            {
                result = await run(cancel.Token);
            }
            catch (OperationCanceledException)
            {
                result = new PickOutcome("cancelled", string.Empty, null, pick.Replaced ? "A new capture was started" : "Cancelled in the editor");
            }
            catch (Exception exception)
            {
                _logger.LogError(exception, "{What} picker failed", what);
                result = new PickOutcome("failed", string.Empty, null, exception.Message);
            }
            finally
            {
                lock (_pickGate)
                {
                    if (_desktopPick == pick) _desktopPick = null;
                }
                cancel.Dispose();
            }
            if (pick.Replaced) result = new PickOutcome("cancelled", string.Empty, null, "A new capture was started");
            else Foreground.Bring(editorWindow);
            _activity.Add(ExecutionLogLevel.Info, $"{what} capture {result.Status}");
            var payload = new Dictionary<string, object?> { ["captureId"] = captureId, ["status"] = result.Status, ["message"] = result.Message };
            if (result.Field.Length > 0) payload[result.Field] = result.Value;
            await EmitAsync(resultEvent, payload, CancellationToken.None);
        });
        return null;
    }

    /// <summary>
    /// While web capture <paramref name="captureId"/> runs, also captures a click on the browser's
    /// own UI (a native dialog, the address bar) as a desktop element; the first result of the
    /// capture wins. Needs the tray app's picker; does nothing without it.
    /// </summary>
    private void StartBrowserUiWatch(string captureId)
    {
        if (_desktopPicker is not { } picker) return;
        // Like a desktop pick, a forgotten capture does not watch the mouse forever.
        var cancel = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        lock (_browserUiGate)
        {
            _browserUiWatch?.Cancel.Cancel();
            _browserUiWatch = (captureId, cancel);
        }
        _ = Task.Run(async () =>
        {
            try
            {
                var result = await picker.WatchBrowserUiAsync(BrowserUiRules.BrowserProcesses.ToList(), cancel.Token);
                if (result.Status == "captured" && result.Element is { } element && !cancel.IsCancellationRequested)
                {
                    await _webCapture.FinishWithDesktopElementAsync(captureId, element);
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                _logger.LogWarning(exception, "Watching the browser's own UI for web capture {CaptureId} failed", captureId);
            }
            catch (OperationCanceledException)
            {
                // The capture ended another way.
            }
            finally
            {
                lock (_browserUiGate)
                {
                    if (_browserUiWatch?.Cancel == cancel) _browserUiWatch = null;
                }
                cancel.Dispose();
            }
        });
    }

    /// <summary>Stops watching the browser's own UI for <paramref name="captureId"/> (null: whichever capture it is).</summary>
    private void StopBrowserUiWatch(string? captureId)
    {
        lock (_browserUiGate)
        {
            if (_browserUiWatch is not { } watch || (captureId is not null && watch.CaptureId != captureId)) return;
            _browserUiWatch = null;
            try
            {
                watch.Cancel.Cancel();
            }
            catch (ObjectDisposedException)
            {
                // It has just ended by itself.
            }
        }
    }

    private string? StartDesktopPick(string captureId, nint editorWindow, Botream.Agent.Core.Interfaces.DesktopTechnology technology) =>
        StartPick(captureId, editorWindow, "Desktop element", AgentEvents.CaptureDesktopResult, async cancellationToken =>
        {
            var result = await _desktopPicker!.PickAsync(cancellationToken, technology);
            return new PickOutcome(result.Status, "element", result.Element, result.Message);
        });

    /// <summary>
    /// Area pick for <c>wait --type:screenchange</c>. With the command's --window (sent as
    /// <c>window</c>) the area is made relative to that window; otherwise to the window under the
    /// area, or to the screen when there is none.
    /// </summary>
    private string? StartRegionPick(string captureId, nint editorWindow, JsonElement request) =>
        StartPick(captureId, editorWindow, "Screen area", AgentEvents.CaptureRegionResult, async cancellationToken =>
        {
            var point = request.TryGetProperty("point", out var pointValue) && pointValue.ValueKind == JsonValueKind.True;
            var picked = await _desktopPicker!.PickRegionAsync(cancellationToken, point);
            if (picked.Status != "captured" || picked.Area is not { } area) return new PickOutcome(picked.Status, string.Empty, null, picked.Message);

            PickedWindow? relativeTo = picked.Window;
            var source = picked.Window is null ? null : "detected";
            if (CaptureWindowQuery(request) is { } query && _desktop is not null)
            {
                using var desktop = _desktop.Create();
                Botream.Agent.Core.Interfaces.WindowInfo info;
                try
                {
                    info = await desktop.WaitForWindowAsync(query, TimeSpan.FromSeconds(2), cancellationToken);
                }
                catch (TimeoutException)
                {
                    return new PickOutcome("failed", string.Empty, null, $"The window of --window ({query}) is not open. Open it, then mark the area again");
                }
                relativeTo = new PickedWindow(info.Title, info.Path, info.Path is null ? string.Empty : Path.GetFileNameWithoutExtension(info.Path), new ScreenRect(info.X, info.Y, info.Width, info.Height));
                source = "command";
            }

            var region = relativeTo is null ? area : Intersect(area, relativeTo.Bounds);
            if (region is null) return new PickOutcome("failed", string.Empty, null, $"The area is outside the window '{relativeTo!.Title}'");
            // image --image: the marked area is the picture to look for.
            string? picture = null;
            if (request.TryGetProperty("picture", out var wantsPicture) && wantsPicture.ValueKind == JsonValueKind.True)
            {
                if (region.Width < 4 || region.Height < 4) return new PickOutcome("failed", string.Empty, null, "Mark a larger area: the picture needs at least 4×4 pixels");
                // The marking overlay has just closed: let the screen repaint first.
                await Task.Delay(200, cancellationToken);
                picture = "data:image/png;base64," + Convert.ToBase64String(Botream.Agent.Automation.Desktop.PictureFile.CaptureScreenPng(region.X, region.Y, region.Width, region.Height));
            }
            // sap --id: the SAP GUI component under the picked point.
            object? sapElement = null;
            if (request.TryGetProperty("sap", out var wantsSap) && wantsSap.ValueKind == JsonValueKind.True)
            {
                if (_sap is null) return new PickOutcome("failed", string.Empty, null, "This agent cannot reach SAP GUI");
                Botream.Agent.Core.Interfaces.SapElement? element;
                try
                {
                    element = await Task.Run(() => _sap.ElementAt(area.X, area.Y), cancellationToken);
                }
                catch (InvalidOperationException exception)
                {
                    return new PickOutcome("failed", string.Empty, null, exception.Message);
                }
                if (element is null) return new PickOutcome("failed", string.Empty, null, "No SAP GUI component there: click a field, button or table in an open SAP window (SAP GUI scripting must be on)");
                sapElement = new { id = element.Id, type = element.Type, text = element.Text };
            }
            return new PickOutcome("captured", "region", new
            {
                picture,
                sapElement,
                x = relativeTo is null ? region.X : region.X - relativeTo.Bounds.X,
                y = relativeTo is null ? region.Y : region.Y - relativeTo.Bounds.Y,
                width = region.Width,
                height = region.Height,
                screen = new { x = area.X, y = area.Y, width = area.Width, height = area.Height },
                window = relativeTo is null ? null : new { title = relativeTo.Title, path = relativeTo.Path, processName = relativeTo.ProcessName },
                windowSource = source,
            }, null);
        });

    /// <summary>The part of <paramref name="area"/> inside <paramref name="bounds"/>; null when they do not overlap.</summary>
    private static ScreenRect? Intersect(ScreenRect area, ScreenRect bounds)
    {
        var left = Math.Max(area.X, bounds.X);
        var top = Math.Max(area.Y, bounds.Y);
        var right = Math.Min(area.X + area.Width, bounds.X + bounds.Width);
        var bottom = Math.Min(area.Y + area.Height, bounds.Y + bounds.Height);
        return right > left && bottom > top ? new ScreenRect(left, top, right - left, bottom - top) : null;
    }

    private async Task HeartbeatAsync(CancellationToken cancellationToken)
    {
        using var timer = new PeriodicTimer(HeartbeatInterval);
        try
        {
            while (await timer.WaitForNextTickAsync(cancellationToken))
            {
                await EmitAsync(AgentEvents.Heartbeat, new { runningExecutions = _host.Current is null ? 0 : 1 }, cancellationToken);
            }
        }
        catch (OperationCanceledException)
        {
            // Connection closed.
        }
    }

    private static string Describe(string message, AgentSettings settings) =>
        message.Contains("actively refused", StringComparison.OrdinalIgnoreCase) || message.Contains("No connection could be made", StringComparison.OrdinalIgnoreCase)
            ? $"The server at {settings.ServerUrl} is not reachable"
            : message;

    /// <summary>Connected or waiting for approval, as the server last said; logs each change once.</summary>
    private void ApplyApproval()
    {
        var approval = _approval;
        SetState(approval == "Pending" ? ConnectionState.AwaitingApproval : ConnectionState.Connected, null);
        lock (_approvalGate)
        {
            if (approval is null || approval == _announcedApproval) return;
            var first = _announcedApproval is null;
            _announcedApproval = approval;
            if (approval == "Pending")
                _activity.Add(ExecutionLogLevel.Warning, "Waiting for an administrator to approve this agent (Administration → Agents). No task runs until then.");
            else if (approval == "Approved" && !first)
                _activity.Add(ExecutionLogLevel.Info, "An administrator approved this agent: it now runs tasks");
        }
    }

    private void SetState(ConnectionState state, string? error) =>
        SetState(state, error, state is ConnectionState.Connected or ConnectionState.AwaitingApproval ? 0 : FailedAttempts, null);

    private void SetState(ConnectionState state, string? error, int failedAttempts, DateTimeOffset? nextRetryAt)
    {
        if (State == state && LastError == error && FailedAttempts == failedAttempts && NextRetryAt == nextRetryAt) return;
        State = state;
        LastError = error;
        FailedAttempts = failedAttempts;
        NextRetryAt = nextRetryAt;
        Changed?.Invoke();
    }
}
