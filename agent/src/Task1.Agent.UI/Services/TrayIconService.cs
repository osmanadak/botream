using System.Windows;
using System.Windows.Controls;
using CommunityToolkit.Mvvm.Input;
using H.NotifyIcon;
using Task1.Agent.Hosting;

namespace Task1.Agent.UI.Services;

/// <summary>
/// The notification-area icon: its dot shows the connection state (green connected, amber
/// connecting, red disconnected, grey not configured); the menu opens the windows.
/// </summary>
public sealed class TrayIconService(AgentConnection connection, ExecutionHost host, WindowService windows) : IDisposable
{
    private TaskbarIcon? _icon;
    private MenuItem? _statusItem;
    private string? _notifiedRefusal;
    private bool _notifiedApproval;

    public void Create()
    {
        _statusItem = new MenuItem { IsEnabled = false };
        var menu = new ContextMenu
        {
            Items =
            {
                _statusItem,
                new Separator(),
                Item("Open dashboard", () => windows.ShowDashboard()),
                Item("View logs", () => windows.ShowDashboard(logsTab: true)),
                Item("Settings", windows.ShowSettings),
                Item("Reconnect", () => _ = Task.Run(connection.StartAsync)),
                new Separator(),
                Item("Exit", () => _ = ((App)Application.Current).ExitAsync()),
            },
        };
        _icon = new TaskbarIcon
        {
            ContextMenu = menu,
            LeftClickCommand = new RelayCommand(() => windows.ShowDashboard()),
            NoLeftClickDelay = true,
        };
        _icon.ForceCreate(enablesEfficiencyMode: false);

        connection.Changed += Refresh;
        host.Changed += Refresh;
        Refresh();
    }

    public void Dispose()
    {
        connection.Changed -= Refresh;
        host.Changed -= Refresh;
        // An open menu would stay on screen once its icon is gone.
        if (_icon?.ContextMenu is { } menu) menu.IsOpen = false;
        _icon?.Dispose();
        _icon = null;
    }

    private static MenuItem Item(string header, Action action)
    {
        var item = new MenuItem { Header = header };
        item.Click += (_, _) => action();
        return item;
    }

    private void Refresh()
    {
        Application.Current?.Dispatcher.BeginInvoke(() =>
        {
            if (_icon is null) return;
            var status = Describe();
            _icon.Icon = StatusIcons.For(connection.State);
            // Windows cuts tray tooltips at 127 characters.
            var tooltip = $"Botream Agent · {status}";
            _icon.ToolTipText = tooltip.Length > 127 ? tooltip[..126] + "…" : tooltip;
            _statusItem!.Header = status;
            NotifyRefusal();
        });
    }

    /// <summary>A refusal or a pending approval needs a person: say so once instead of waiting silently.</summary>
    private void NotifyRefusal()
    {
        if (connection.State == ConnectionState.AwaitingApproval)
        {
            if (_notifiedApproval) return;
            _notifiedApproval = true;
            _icon?.ShowNotification("Botream Agent is waiting for approval", "An administrator has to approve this agent under Administration → Agents before it runs tasks.");
            return;
        }
        if (connection.State == ConnectionState.Connected) _notifiedApproval = false;

        if (connection.State != ConnectionState.Refused || connection.LastError is not { } reason)
        {
            if (connection.State == ConnectionState.Connected) _notifiedRefusal = null;
            return;
        }
        if (reason == _notifiedRefusal) return;
        _notifiedRefusal = reason;
        _icon?.ShowNotification("Botream Agent cannot connect", $"{reason}. {ReconnectPolicy.AdviceFor(reason)}");
    }

    private string Describe()
    {
        var running = host.Current;
        return connection.State switch
        {
            ConnectionState.Connected when running is not null => $"Running {running.TaskName}",
            ConnectionState.Connected => "Connected",
            ConnectionState.AwaitingApproval => "Waiting for administrator approval",
            ConnectionState.Connecting => connection.FailedAttempts > 0 ? "Reconnecting…" : "Connecting…",
            ConnectionState.Disconnected => "Disconnected, retrying",
            ConnectionState.Refused => $"Refused: {connection.LastError}",
            _ => "Not configured",
        };
    }
}
