using System.Windows;
using System.Windows.Markup;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Services;
using Botream.Agent.UI.ViewModels;
using Botream.Agent.UI.Views;

namespace Botream.Agent.UI;

/// <summary>
/// The tray app: runs in the signed-in user's session, so it can drive the desktop, and hosts the
/// agent connection and execution engine for this machine. One instance per user — or, for an
/// installed agent (see <see cref="AgentUiMode"/>), one per machine.
/// </summary>
public partial class App : Application
{
    private const string SingleInstanceName = "Botream.Agent.UI.SingleInstance";
    private Mutex? _singleInstance;
    private EventWaitHandle? _showSignal;
    private IHost? _host;

    public static IServiceProvider Services => ((App)Current)._host!.Services;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        var mode = AgentUiMode.FromArgs(e.Args, out var hostArgs);
        UseLanguage();

        // Same indigo accent as the web app.
        Wpf.Ui.Appearance.ApplicationAccentColorManager.Apply(System.Windows.Media.Color.FromRgb(0x4F, 0x46, 0xE5), Wpf.Ui.Appearance.ApplicationTheme.Light);

        if (mode.EditSettings)
        {
            ShowSettingsEditor(mode, hostArgs);
            return;
        }

        // An installed agent is one agent per machine, whoever is signed in.
        var instanceName = mode.Machine ? $@"Global\{SingleInstanceName}.Machine" : SingleInstanceName;
        if (!TryBecomeSingleInstance(instanceName))
        {
            // Already running: ask that instance to show its dashboard and quit.
            if (EventWaitHandle.TryOpenExisting(instanceName + ".Show", out var signal)) signal.Set();
            Shutdown();
            return;
        }

        _host = BuildHost(mode, hostArgs);
        await _host.StartAsync();

        // A UI glitch must not take the agent (and a running task) down with it.
        DispatcherUnhandledException += (_, args) =>
        {
            Services.GetRequiredService<AgentActivityLog>().Add(Botream.Agent.Core.Models.ExecutionLogLevel.Error, $"UI error: {args.Exception.Message}");
            args.Handled = true;
        };

        Services.GetRequiredService<TrayIconService>().Create();
        Services.GetRequiredService<ProgressWindowService>().Start();
        Services.GetRequiredService<WebCaptureBridge>().Start();
        ListenForShowRequests(instanceName);

        var connection = Services.GetRequiredService<AgentConnection>();
        // The BotreamAgent service starts an installed agent; the Run key is only for per-user copies.
        AutoStart.Apply(!mode.Machine && connection.Settings.StartWithWindows);
        if (mode.Machine)
        {
            RobotSession.Apply(connection.Settings.Unattended);
            Services.GetRequiredService<SettingsFileWatcher>().Start();
            // The service does not update the agent while this says a task runs.
            Services.GetRequiredService<ExecutionBusySignal>().Start();
        }
        await connection.StartAsync();
        if (!connection.Settings.IsComplete) Services.GetRequiredService<WindowService>().ShowSettings();
    }

    /// <summary>Stops the connection (cancelling a running task) and exits.</summary>
    public async Task ExitAsync()
    {
        try
        {
            if (_host is not null)
            {
                await Services.GetRequiredService<AgentConnection>().StopAsync();
                Services.GetRequiredService<TrayIconService>().Dispose();
                await _host.StopAsync(TimeSpan.FromSeconds(5));
                // Not Dispose(): some services (the connection, the capture bridge) only dispose asynchronously.
                await ((IAsyncDisposable)_host).DisposeAsync();
            }
            _showSignal?.Dispose();
            _singleInstance?.ReleaseMutex();
            _singleInstance?.Dispose();
        }
        finally
        {
            // Whatever failed while stopping, the process must not stay behind without its tray icon.
            Shutdown();
        }
    }

    /// <summary>
    /// The user's language for every text and window of the tray app, before the first one is created.
    /// WPF formats bound values with the same culture; the process culture (which tasks use) is untouched.
    /// Only FrameworkElement's default is changed: content elements (Run, Paragraph) inherit the language
    /// from the element they are in, and WPF already registers their own default, so overriding it again
    /// throws and the app would not start.
    /// </summary>
    internal static void UseLanguage()
    {
        Loc.Use(LanguagePreference.ForCurrentUser().Load());
        var language = XmlLanguage.GetLanguage(Loc.Culture.IetfLanguageTag);
        FrameworkElement.LanguageProperty.OverrideMetadata(typeof(FrameworkElement), new FrameworkPropertyMetadata(language));
    }

    private static IHost BuildHost(AgentUiMode mode, string[] hostArgs)
    {
        var builder = Host.CreateApplicationBuilder(hostArgs);
        // --settings <file> points a development instance at another server without touching the real settings.
        var settingsPath = builder.Configuration["settings"];
        var store = mode.Machine ? AgentSettingsStore.ForMachine()
            : settingsPath is null ? AgentSettingsStore.ForCurrentUser()
            : new AgentSettingsStore(System.IO.Path.GetFullPath(settingsPath));
        // Registered first: the trigger host takes it when it is built.
        builder.Services.AddSingleton<Botream.Agent.Hosting.Triggers.IHotkeyRegistry, WpfHotkeyRegistry>();
        builder.Services.AddBotreamAgentHost(store);
        builder.Services.AddSingleton(mode);
        builder.Services.AddSingleton<Botream.Agent.Core.Interfaces.IUserPrompt, WpfUserPrompt>();
        builder.Services.AddSingleton<IDesktopElementPicker, DesktopPicker>();
        builder.Services.AddSingleton<ICaptureCancelConfirmation, CaptureCancelPrompt>();
        builder.Services.AddSingleton<IPathPicker, WpfPathPicker>();
        builder.Services.AddSingleton<IDesktopRecorder, DesktopRecorder>();
        builder.Services.AddSingleton<Botream.Agent.Core.Interfaces.IScreenHighlighter, WpfScreenHighlighter>();
        builder.Services.AddSingleton<WindowService>();
        builder.Services.AddSingleton<TrayIconService>();
        builder.Services.AddSingleton<ProgressWindowService>();
        builder.Services.AddSingleton<SettingsFileWatcher>();
        builder.Services.AddSingleton<ExecutionBusySignal>();
        builder.Services.AddSingleton<DashboardViewModel>();
        builder.Services.AddTransient<SettingsViewModel>();
        builder.Services.AddTransient<DashboardWindow>();
        builder.Services.AddTransient<SettingsWindow>();
        return builder.Build();
    }

    /// <summary>The elevated copy started by "Change as administrator": only the settings window, no connection.</summary>
    private void ShowSettingsEditor(AgentUiMode mode, string[] hostArgs)
    {
        _host = BuildHost(mode, hostArgs);
        var window = Services.GetRequiredService<SettingsWindow>();
        window.Closed += async (_, _) =>
        {
            try
            {
                await ((IAsyncDisposable)_host).DisposeAsync();
            }
            finally
            {
                Shutdown();
            }
        };
        window.Show();
        window.Activate();
    }

    private bool TryBecomeSingleInstance(string name)
    {
        try
        {
            _singleInstance = new Mutex(true, name, out var isFirst);
            return isFirst;
        }
        catch (UnauthorizedAccessException)
        {
            // Held by another user's session of this machine.
            return false;
        }
    }

    private void ListenForShowRequests(string instanceName)
    {
        _showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, instanceName + ".Show");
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
