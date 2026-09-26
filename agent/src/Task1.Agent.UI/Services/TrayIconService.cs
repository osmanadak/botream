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
                Item("Reconnect", () => _ = connection.StartAsync()),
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
            _icon.ToolTipText = $"Task1 Agent · {status}";
            _statusItem!.Header = status;
        });
    }

    private string Describe()
    {
        var running = host.Current;
        return connection.State switch
        {
            ConnectionState.Connected when running is not null => $"Running {running.TaskName}",
            ConnectionState.Connected => "Connected",
            ConnectionState.Connecting => "Connecting…",
            ConnectionState.Disconnected => "Disconnected",
            _ => "Not configured",
        };
    }
}
