using System.Reflection;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using SocketIOClient;
using SocketIOClient.Common;
using Task1.Agent.Automation.Desktop;
using Task1.Agent.Core.Models;

namespace Task1.Agent.Hosting;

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
    private readonly WebCaptureBridge _webCapture;
    private readonly IDesktopElementPicker? _desktopPicker;
    private readonly Task1.Agent.Core.Interfaces.IDesktopAutomationFactory? _desktop;
    private readonly AgentActivityLog _activity;
    private readonly object _pickGate = new();
    private DesktopPick? _desktopPick;

    /// <summary>Editor window to return to when the running web capture ends.</summary>
    private nint _webEditorWindow;

    /// <summary>The desktop capture in progress; <see cref="Replaced"/> when a newer capture took over.</summary>
    private sealed class DesktopPick(string captureId, CancellationTokenSource cancel)
    {
        public string CaptureId { get; } = captureId;

        public CancellationTokenSource Cancel { get; } = cancel;

        public bool Replaced { get; set; }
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
        Task1.Agent.Core.Interfaces.IDesktopAutomationFactory? desktop = null)
    {
        _desktop = desktop;
        _store = store;
        _host = host;
        _webCapture = webCapture;
        _desktopPicker = desktopPicker;
        _activity = activity;
        _logger = logger;
        Settings = store.Load();
        webCapture.CaptureFinished += result =>
        {
            // The extension returns to the editor tab only in its own browser; the editor may be in another one.
            if (result.Status is "captured" or "cancelled") Foreground.Bring(Interlocked.Exchange(ref _webEditorWindow, 0));
            _ = EmitAsync(AgentEvents.CaptureWebResult, new
            {
                captureId = result.CaptureId,
                status = result.Status,
                element = result.Element,
                message = result.Message,
            }, CancellationToken.None);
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
                SetState(ConnectionState.Stopped, "Enter the server URL, agent name and registration token in Settings");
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
    /// window, <c>Task1.Agent.exe configure</c>). Reconnects only when the connection itself changes.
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

    /// <summary>Emits an event and returns the server's acknowledgement payload; null when it failed.</summary>
    public async Task<JsonElement?> RequestAsync(string eventName, object payload, CancellationToken cancellationToken)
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
            return await reply.Task.WaitAsync(AckTimeout, cancellationToken);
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
            Auth = new
            {
                token = settings.RegistrationToken,
                machineKey = settings.MachineKey,
                name = settings.AgentName,
                machineName = Environment.MachineName,
                osVersion = Environment.OSVersion.VersionString,
                agentVersion = AgentVersion,
            },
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
        client.OnDisconnected += (_, reason) => closed.TrySetResult(reason);
        client.OnError += (_, message) =>
        {
            refusal = message;
            closed.TrySetResult(message);
        };
        client.On(AgentEvents.Execute, async context =>
        {
            var accepted = _host.TryStart(context.GetValue<JsonElement>(0), this);
            await context.SendAckDataAsync([new { accepted }]);
        });
        client.On(AgentEvents.Cancel, async context =>
        {
            var executionId = context.GetValue<JsonElement>(0).GetProperty("executionId").GetString() ?? string.Empty;
            var accepted = _host.Cancel(executionId);
            if (accepted) _activity.Add(ExecutionLogLevel.Warning, $"Cancel requested for execution {executionId}");
            await context.SendAckDataAsync([new { accepted }]);
        });
        client.On(AgentEvents.Debug, async context =>
        {
            var accepted = _host.Debug(context.GetValue<JsonElement>(0));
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
                ? "Web capture needs the Task1 Agent tray app on the computer where Chrome runs"
                : !_webCapture.IsExtensionConnected
                    ? "The Task1 Chrome extension is not connected to this agent. Install it and keep Chrome open"
                    : null;
            if (reason is null && !await _webCapture.StartCaptureAsync(captureId)) reason = "Could not reach the Chrome extension";
            await context.SendAckDataAsync([new { accepted = reason is null, reason }]);
        });
        client.On(AgentEvents.CaptureDesktopStart, async context =>
        {
            var request = context.GetValue<JsonElement>(0);
            var captureId = request.GetProperty("captureId").GetString() ?? string.Empty;
            // The window in front is the editor the user clicked Capture in; the pick returns to it.
            var editorWindow = Foreground.Current();
            if (_desktopPicker is not null && _host.Current is null) await BringCaptureWindowToFrontAsync(request);
            var reason = StartDesktopPick(captureId, editorWindow);
            await context.SendAckDataAsync([new { accepted = reason is null, reason }]);
        });
        client.On(AgentEvents.CaptureDesktopCancel, context =>
        {
            var captureId = context.GetValue<JsonElement>(0).GetProperty("captureId").GetString();
            lock (_pickGate)
            {
                if (_desktopPick is { } pick && pick.CaptureId == captureId) pick.Cancel.Cancel();
            }
            return Task.CompletedTask;
        });
        client.On(AgentEvents.WindowsList, async context =>
        {
            object reply;
            if (_desktopPicker is null || _desktop is null)
            {
                reply = new { reason = "Listing windows needs the Task1 Agent tray app (the Windows service has no desktop)" };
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
        client.On(AgentEvents.CaptureWebCancel, async context =>
        {
            var captureId = context.GetValue<JsonElement>(0).GetProperty("captureId").GetString() ?? string.Empty;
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
        if (_desktop is null || !request.TryGetProperty("window", out var window) || window.ValueKind != JsonValueKind.Object) return;
        static string? Part(JsonElement element, string name) =>
            element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String && value.GetString() is { Length: > 0 } text ? text : null;
        var query = new Task1.Agent.Core.Interfaces.WindowQuery(Part(window, "path"), Part(window, "title"));
        if (query.Path is null && query.Title is null) return;
        try
        {
            using var desktop = _desktop.Create();
            await desktop.WindowActionAsync(query, Task1.Agent.Core.Interfaces.WindowAction.Activate, TimeSpan.FromSeconds(2), CancellationToken.None);
        }
        catch (Exception exception)
        {
            _activity.Add(ExecutionLogLevel.Warning, $"Could not bring {query} to the front: {exception.Message}");
        }
    }

    /// <summary>
    /// Starts the desktop picker in the background; returns why it cannot, or null. A capture
    /// still in progress (e.g. left open in another editor tab) is replaced, as web captures are.
    /// After a pick, or a cancel in the picker, <paramref name="editorWindow"/> comes back to the front.
    /// </summary>
    private string? StartDesktopPick(string captureId, nint editorWindow)
    {
        if (_desktopPicker is null) return "Desktop capture needs the Task1 Agent tray app (the Windows service has no desktop)";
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
        _activity.Add(ExecutionLogLevel.Info, "Desktop capture started: click the element");
        _ = Task.Run(async () =>
        {
            DesktopPickResult result;
            try
            {
                result = await _desktopPicker.PickAsync(cancel.Token);
            }
            catch (OperationCanceledException)
            {
                result = DesktopPickResult.Cancelled(pick.Replaced ? "A new capture was started" : "Cancelled in the editor");
            }
            catch (Exception exception)
            {
                _logger.LogError(exception, "Desktop picker failed");
                result = new DesktopPickResult("failed", null, exception.Message);
            }
            finally
            {
                lock (_pickGate)
                {
                    if (_desktopPick == pick) _desktopPick = null;
                }
                cancel.Dispose();
            }
            if (pick.Replaced) result = DesktopPickResult.Cancelled("A new capture was started");
            else Foreground.Bring(editorWindow);
            _activity.Add(ExecutionLogLevel.Info, result.Status == "captured" ? "Desktop element captured" : $"Desktop capture {result.Status}");
            await EmitAsync(AgentEvents.CaptureDesktopResult, new { captureId, status = result.Status, element = result.Element, message = result.Message }, CancellationToken.None);
        });
        return null;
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
