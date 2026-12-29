using System.Collections.ObjectModel;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Windows;
using System.Windows.Media;
using System.Windows.Threading;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Botream.Agent.Core.Models;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Services;

namespace Botream.Agent.UI.ViewModels;

public sealed record RecentExecutionItem(string TaskName, string When, string Duration, string Status, Brush StatusBrush, string? Error);

public sealed record LogItem(string Time, string Level, string Message, Brush Brush);

/// <summary>Connection status, machine info, the running task, recent runs and the local log.</summary>
public sealed partial class DashboardViewModel : ObservableObject
{
    private const int MaxLogItems = 1000;
    private static readonly Brush Success = Frozen(0x16, 0xA3, 0x4A);
    private static readonly Brush Warning = Frozen(0xD9, 0x77, 0x06);
    private static readonly Brush Danger = Frozen(0xDC, 0x26, 0x26);
    private static readonly Brush Muted = Frozen(0x9C, 0xA3, 0xAF);
    private static readonly Brush Text = Frozen(0x37, 0x41, 0x51);

    private readonly AgentConnection _connection;
    private readonly ExecutionHost _host;
    private readonly WindowService _windows;
    private readonly DispatcherTimer _elapsedTimer;
    private readonly DispatcherTimer _retryTimer;

    public DashboardViewModel(AgentConnection connection, ExecutionHost host, AgentActivityLog activity, WindowService windows)
    {
        _connection = connection;
        _host = host;
        _windows = windows;
        MachineName = Environment.MachineName;
        OsVersion = Environment.OSVersion.VersionString;
        AgentVersion = AgentConnection.AgentVersion;
        IpAddress = FindIpAddress();

        foreach (var entry in activity.Entries.TakeLast(MaxLogItems)) Logs.Add(ToItem(entry));
        _elapsedTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _elapsedTimer.Tick += (_, _) => UpdateElapsed();
        // Counts down to the next connection attempt while disconnected.
        _retryTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _retryTimer.Tick += (_, _) => RefreshConnection();

        connection.Changed += () => OnUi(RefreshConnection);
        host.Changed += () => OnUi(RefreshExecutions);
        activity.Added += entry => OnUi(() => AddLog(entry));
        RefreshConnection();
        RefreshExecutions();
    }

    public string MachineName { get; }

    public string OsVersion { get; }

    public string AgentVersion { get; }

    public string IpAddress { get; }

    public ObservableCollection<RecentExecutionItem> Recent { get; } = [];

    public ObservableCollection<LogItem> Logs { get; } = [];

    [ObservableProperty]
    private string _statusText = string.Empty;

    [ObservableProperty]
    private string? _statusDetail;

    [ObservableProperty]
    private Brush _statusBrush = Muted;

    [ObservableProperty]
    private string _agentName = string.Empty;

    [ObservableProperty]
    private string _serverUrl = string.Empty;

    [ObservableProperty]
    private string? _currentTask;

    [ObservableProperty]
    private string _currentElapsed = string.Empty;

    public bool IsRunning => CurrentTask is not null;

    public bool HasRecent => Recent.Count > 0;

    [RelayCommand]
    // Off the UI thread: stopping the old connection waits for it to wind down.
    private Task Reconnect() => Task.Run(_connection.StartAsync);

    [RelayCommand]
    private void OpenSettings() => _windows.ShowSettings();

    [RelayCommand]
    private void StopCurrent()
    {
        if (_host.Current is { } running) _host.Cancel(running.ExecutionId);
    }

    [RelayCommand]
    private void CopyLogs() =>
        Clipboard.SetText(string.Join(Environment.NewLine, Logs.Select(log => $"{log.Time}  {log.Level,-7}  {log.Message}")));

    [RelayCommand]
    private void ClearLogs() => Logs.Clear();

    partial void OnCurrentTaskChanged(string? value) => OnPropertyChanged(nameof(IsRunning));

    private void RefreshConnection()
    {
        var settings = _connection.Settings;
        AgentName = settings.AgentName;
        ServerUrl = settings.ServerUrl;
        var state = _connection.State;
        var retry = RetryText(_connection.NextRetryAt);
        (StatusText, StatusBrush) = state switch
        {
            ConnectionState.Connected => (Loc.T("Connected"), Success),
            ConnectionState.AwaitingApproval => (Loc.T("Waiting for approval"), Warning),
            ConnectionState.Connecting when _connection.FailedAttempts > 0 => (Loc.T("Reconnecting… (attempt {attempt})", ("attempt", _connection.FailedAttempts + 1)), Warning),
            ConnectionState.Connecting => (Loc.T("Connecting…"), Warning),
            ConnectionState.Disconnected => (retry is null ? Loc.T("Disconnected") : Loc.T("Disconnected · retrying {when}", ("when", retry)), Danger),
            ConnectionState.Refused => (Loc.T("Refused by the server"), Danger),
            _ => (Loc.T("Not configured"), Muted),
        };
        StatusDetail = state switch
        {
            ConnectionState.Connected => Loc.T("Ready to run tasks from {server}", ("server", settings.ServerUrl)),
            ConnectionState.AwaitingApproval =>
                Loc.T("Connected to {server}, but an administrator has to approve this agent (Administration → Agents in the web app) before it runs tasks.", ("server", settings.ServerUrl)),
            ConnectionState.Refused when _connection.LastError is { } reason =>
                // The reason comes from the server; the advice is one of the agent's own texts.
                $"{reason}. {Loc.T(ReconnectPolicy.AdviceFor(reason))}{(retry is null ? string.Empty : " " + Loc.T("Trying again {when}.", ("when", retry)))}",
            // Mostly from the server or the network; the agent's own static texts have translations.
            _ => _connection.LastError is { } error ? Loc.T(error) : null,
        };
        if (_connection.NextRetryAt is not null) _retryTimer.Start();
        else _retryTimer.Stop();
    }

    private static string? RetryText(DateTimeOffset? at)
    {
        if (at is not { } when) return null;
        var seconds = (int)Math.Ceiling((when - DateTimeOffset.Now).TotalSeconds);
        return seconds <= 0 ? Loc.T("now") : Loc.T("in {seconds} s", ("seconds", seconds));
    }

    private void RefreshExecutions()
    {
        CurrentTask = _host.Current?.TaskName;
        UpdateElapsed();
        if (IsRunning) _elapsedTimer.Start();
        else _elapsedTimer.Stop();

        Recent.Clear();
        foreach (var run in _host.Recent)
        {
            var brush = run.Status switch
            {
                ExecutionStatus.Completed => Success,
                ExecutionStatus.Cancelled => Warning,
                _ => Danger,
            };
            Recent.Add(new RecentExecutionItem(run.TaskName, run.StartedAt.ToString("HH:mm:ss", Loc.Culture), FormatDuration(run.Duration), run.Status.ToString(), brush, run.Error));
        }
        OnPropertyChanged(nameof(HasRecent));
    }

    private void UpdateElapsed() =>
        CurrentElapsed = _host.Current is { } running ? FormatDuration(DateTimeOffset.Now - running.StartedAt) : string.Empty;

    private void AddLog(AgentActivity entry)
    {
        Logs.Add(ToItem(entry));
        while (Logs.Count > MaxLogItems) Logs.RemoveAt(0);
    }

    private static LogItem ToItem(AgentActivity entry) => new(
        entry.Timestamp.ToString("HH:mm:ss", Loc.Culture),
        entry.Level.ToString(),
        entry.Message,
        entry.Level switch
        {
            ExecutionLogLevel.Error => Danger,
            ExecutionLogLevel.Warning => Warning,
            ExecutionLogLevel.Debug => Muted,
            _ => Text,
        });

    private static string FormatDuration(TimeSpan duration) =>
        duration.TotalSeconds < 60
            ? Loc.T("{seconds} s", ("seconds", duration.TotalSeconds.ToString("0.0", Loc.Culture)))
            : Loc.T("{minutes} min {seconds} s", ("minutes", (int)duration.TotalMinutes), ("seconds", duration.Seconds));

    private static string FindIpAddress() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(nic => nic.OperationalStatus == OperationalStatus.Up && nic.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(nic => nic.GetIPProperties().UnicastAddresses)
            .Select(address => address.Address)
            .FirstOrDefault(address => address.AddressFamily == AddressFamily.InterNetwork)?.ToString() ?? "–";

    private static void OnUi(Action action) => Application.Current?.Dispatcher.BeginInvoke(action);

    private static SolidColorBrush Frozen(byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }
}
