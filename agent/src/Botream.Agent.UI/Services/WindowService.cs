using System.Windows;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.UI.Views;

namespace Botream.Agent.UI.Services;

/// <summary>Opens the dashboard and settings windows, reusing an open one instead of stacking copies.</summary>
public sealed class WindowService(IServiceProvider services)
{
    private DashboardWindow? _dashboard;
    private SettingsWindow? _settings;

    public void ShowDashboard(bool logsTab = false)
    {
        _dashboard ??= Create<DashboardWindow>(() => _dashboard = null);
        if (logsTab) _dashboard.ShowLogs();
        Activate(_dashboard);
    }

    public void ShowSettings()
    {
        _settings ??= Create<SettingsWindow>(() => _settings = null);
        Activate(_settings);
    }

    private T Create<T>(Action onClosed)
        where T : Window
    {
        var window = services.GetRequiredService<T>();
        window.Closed += (_, _) => onClosed();
        return window;
    }

    private static void Activate(Window window)
    {
        if (!window.IsVisible) window.Show();
        if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
        window.Activate();
        // Tray apps are not the foreground process; flip Topmost to really come to the front.
        window.Topmost = true;
        window.Topmost = false;
        window.Focus();
    }
}
