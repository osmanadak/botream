using System.Reflection;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using SocketIOClient;
using SocketIOClient.Common;
using Task1.Agent.Core.Models;

namespace Task1.Agent.Hosting;

public enum ConnectionState
{
    /// <summary>Not started, or settings are incomplete.</summary>
    Stopped,
    Connecting,
    Connected,
    /// <summary>Lost or refused; retrying with backoff.</summary>
    Disconnected,
}

/// <summary>
/// Keeps the agent connected to the server's <c>/agents</c> namespace: reconnects with exponential
/// backoff (1 s doubling to 60 s), sends heartbeats and relays execution requests to the
/// <see cref="ExecutionHost"/>.
/// </summary>
public sealed class AgentConnection : IAgentChannel, IAsyncDisposable
{
    private static readonly TimeSpan HeartbeatInterval = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan MaxBackoff = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan AckTimeout = TimeSpan.FromSeconds(30);

    private readonly AgentSettingsStore _store;
    private readonly ExecutionHost _host;
    private readonly WebCaptureBridge _webCapture;
    private readonly AgentActivityLog _activity;
    private readonly ILogger<AgentConnection> _logger;
    private readonly SemaphoreSlim _lifecycle = new(1, 1);
    private CancellationTokenSource? _stop;
    private Task _loop = Task.CompletedTask;
    private SocketIO? _client;

    public AgentConnection(AgentSettingsStore store, ExecutionHost host, WebCaptureBridge webCapture, AgentActivityLog activity, ILogger<AgentConnection> logger)
    {
        _store = store;
        _host = host;
        _webCapture = webCapture;
        _activity = activity;
        _logger = logger;
        Settings = store.Load();
        webCapture.CaptureFinished += result => _ = EmitAsync(AgentEvents.CaptureWebResult, new
        {
            captureId = result.CaptureId,
            status = result.Status,
            element = result.Element,
            message = result.Message,
        }, CancellationToken.None);
    }

    /// <summary>Raised (on a background thread) when <see cref="State"/> or <see cref="LastError"/> changes.</summary>
    public event Action? Changed;

    public AgentSettings Settings { get; private set; }

    public ConnectionState State { get; private set; } = ConnectionState.Stopped;

    /// <summary>Why the last attempt failed (for the UI), e.g. "Invalid agent credentials".</summary>
    public string? LastError { get; private set; }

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
        var backoff = TimeSpan.FromSeconds(1);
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

            if (connected) backoff = TimeSpan.FromSeconds(1);
            var delay = backoff + TimeSpan.FromMilliseconds(Random.Shared.Next(0, 500));
            _activity.Add(ExecutionLogLevel.Debug, $"Reconnecting in {delay.TotalSeconds:0} s");
            await Task.Delay(delay, stop);
            backoff = TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxBackoff.Ticks));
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

        client.On(AgentEvents.CaptureWebStart, async context =>
        {
            var captureId = context.GetValue<JsonElement>(0).GetProperty("captureId").GetString() ?? string.Empty;
            var reason = !_webCapture.IsRunning
                ? "Web capture needs the Task1 Agent tray app on the computer where Chrome runs"
                : !_webCapture.IsExtensionConnected
                    ? "The Task1 Chrome extension is not connected to this agent. Install it and keep Chrome open"
                    : null;
            if (reason is null && !await _webCapture.StartCaptureAsync(captureId)) reason = "Could not reach the Chrome extension";
            await context.SendAckDataAsync([new { accepted = reason is null, reason }]);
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
        SetState(ConnectionState.Connected, null);
        _activity.Add(ExecutionLogLevel.Info, $"Connected to {settings.ServerUrl} as '{settings.AgentName}'");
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

    private void SetState(ConnectionState state, string? error)
    {
        if (State == state && LastError == error) return;
        State = state;
        LastError = error;
        Changed?.Invoke();
    }
}
