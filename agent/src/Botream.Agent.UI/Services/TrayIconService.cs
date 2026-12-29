using System.Windows;
using System.Windows.Controls;
using CommunityToolkit.Mvvm.Input;
using H.NotifyIcon;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;

namespace Botream.Agent.UI.Services;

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
                Item(Loc.T("Open dashboard"), () => windows.ShowDashboard()),
                Item(Loc.T("View logs"), () => windows.ShowDashboard(logsTab: true)),
                Item(Loc.T("Settings"), windows.ShowSettings),
                Item(Loc.T("Reconnect"), () => _ = Task.Run(connection.StartAsync)),
                new Separator(),
                Item(Loc.T("Exit"), () => _ = ((App)Application.Current).ExitAsync()),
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
            var tooltip = $"{Loc.T("Botream Agent")} · {status}";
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
            _icon?.ShowNotification(Loc.T("Botream Agent is waiting for approval"), Loc.T("An administrator has to approve this agent under Administration → Agents before it runs tasks."));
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
        // The reason comes from the server; the advice is one of the agent's own texts.
        _icon?.ShowNotification(Loc.T("Botream Agent cannot connect"), $"{reason}. {Loc.T(ReconnectPolicy.AdviceFor(reason))}");
    }

    private string Describe()
    {
        var running = host.Current;
        return connection.State switch
        {
            ConnectionState.Connected when running is not null => Loc.T("Running {task}", ("task", running.TaskName)),
            ConnectionState.Connected => Loc.T("Connected"),
            ConnectionState.AwaitingApproval => Loc.T("Waiting for administrator approval"),
            ConnectionState.Connecting => connection.FailedAttempts > 0 ? Loc.T("Reconnecting…") : Loc.T("Connecting…"),
            ConnectionState.Disconnected => Loc.T("Disconnected, retrying"),
            ConnectionState.Refused => Loc.T("Refused: {reason}", ("reason", connection.LastError)),
            _ => Loc.T("Not configured"),
        };
    }
}
