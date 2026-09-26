using System.Windows;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Task1.Agent.Hosting;
using Task1.Agent.UI.Services;
using Task1.Agent.UI.ViewModels;
using Task1.Agent.UI.Views;

namespace Task1.Agent.UI;

/// <summary>
/// The tray app: runs in the signed-in user's session, so it can drive the desktop, and hosts the
/// agent connection and execution engine for this machine. One instance per user.
/// </summary>
public partial class App : Application
{
    private const string SingleInstanceName = "Task1.Agent.UI.SingleInstance";
    private Mutex? _singleInstance;
    private EventWaitHandle? _showSignal;
    private IHost? _host;

    public static IServiceProvider Services => ((App)Current)._host!.Services;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        _singleInstance = new Mutex(true, SingleInstanceName, out var isFirst);
        if (!isFirst)
        {
            // Already running: ask that instance to show its dashboard and quit.
            if (EventWaitHandle.TryOpenExisting(SingleInstanceName + ".Show", out var signal)) signal.Set();
            Shutdown();
            return;
        }

        // Same indigo accent as the web app.
        Wpf.Ui.Appearance.ApplicationAccentColorManager.Apply(System.Windows.Media.Color.FromRgb(0x4F, 0x46, 0xE5), Wpf.Ui.Appearance.ApplicationTheme.Light);

        var builder = Host.CreateApplicationBuilder(e.Args);
        // --settings <file> points a development instance at another server without touching the real settings.
        var settingsPath = builder.Configuration["settings"];
        builder.Services.AddTask1AgentHost(settingsPath is null ? AgentSettingsStore.ForCurrentUser() : new AgentSettingsStore(System.IO.Path.GetFullPath(settingsPath)));
        builder.Services.AddSingleton<Task1.Agent.Core.Interfaces.IUserPrompt, WpfUserPrompt>();
        builder.Services.AddSingleton<IDesktopElementPicker, DesktopPicker>();
        builder.Services.AddSingleton<WindowService>();
        builder.Services.AddSingleton<TrayIconService>();
        builder.Services.AddSingleton<ProgressWindowService>();
        builder.Services.AddSingleton<DashboardViewModel>();
        builder.Services.AddTransient<SettingsViewModel>();
        builder.Services.AddTransient<DashboardWindow>();
        builder.Services.AddTransient<SettingsWindow>();
        _host = builder.Build();
        await _host.StartAsync();

        // A UI glitch must not take the agent (and a running task) down with it.
        DispatcherUnhandledException += (_, args) =>
        {
            Services.GetRequiredService<AgentActivityLog>().Add(Task1.Agent.Core.Models.ExecutionLogLevel.Error, $"UI error: {args.Exception.Message}");
            args.Handled = true;
        };

        Services.GetRequiredService<TrayIconService>().Create();
        Services.GetRequiredService<ProgressWindowService>().Start();
        Services.GetRequiredService<WebCaptureBridge>().Start();
        ListenForShowRequests();

        var connection = Services.GetRequiredService<AgentConnection>();
        AutoStart.Apply(connection.Settings.StartWithWindows);
        await connection.StartAsync();
        if (!connection.Settings.IsComplete) Services.GetRequiredService<WindowService>().ShowSettings();
    }

    /// <summary>Stops the connection (cancelling a running task) and exits.</summary>
    public async Task ExitAsync()
    {
        if (_host is not null)
        {
            await Services.GetRequiredService<AgentConnection>().StopAsync();
            Services.GetRequiredService<TrayIconService>().Dispose();
            await _host.StopAsync(TimeSpan.FromSeconds(5));
            _host.Dispose();
        }
        _showSignal?.Dispose();
        _singleInstance?.ReleaseMutex();
        _singleInstance?.Dispose();
        Shutdown();
    }

    private void ListenForShowRequests()
    {
        _showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, SingleInstanceName + ".Show");
        var thread = new Thread(() =>
        {
            while (_showSignal.WaitOne())
            {
                Dispatcher.Invoke(() => Services.GetRequiredService<WindowService>().ShowDashboard());
            }
        }) { IsBackground = true, Name = "Show requests" };
        thread.Start();
    }
}
