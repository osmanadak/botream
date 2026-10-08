using Microsoft.Extensions.Hosting.WindowsServices;
using Task1.Agent;
using Task1.Agent.CommandLine;
using Task1.Agent.Hosting;
using Task1.Agent.Sessions;

// Administration commands (configure, autologon) used by the installer.
if (args.Length > 0 && AgentCommandLine.Handles(args)) return AgentCommandLine.Run(args);

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = AgentInstallation.ServiceName);
var settingsPath = builder.Configuration["settings"];

if (WindowsServiceHelpers.IsWindowsService() && settingsPath is null)
{
    // The installed service ("BotreamAgent", LocalSystem, starts at boot): keeps the agent — the tray
    // app — running on the signed-in user's desktop, where desktop and browser automation work.
    // Windows Logs > Application, source "Botream Agent" (warnings, see appsettings.json), and daily files.
    builder.Services.Configure<Microsoft.Extensions.Logging.EventLog.EventLogSettings>(settings => settings.SourceName = "Botream Agent");
    builder.Logging.AddProvider(new FileLoggerProvider(FileLoggerProvider.DefaultFolder));
    var store = AgentSettingsStore.ForMachine();
    // Creates the machine's identity before the first tray app (a standard user) reads it.
    store.Load();
    var trayExecutable = builder.Configuration["tray"] ?? Path.Combine(AppContext.BaseDirectory, AgentInstallation.TrayExecutableName);
    builder.Services.AddSingleton(TimeProvider.System);
    builder.Services.AddSingleton<IWindowsSessions, WindowsSessions>();
    builder.Services.AddSingleton<IUserProcessLauncher, UserProcessLauncher>();
    builder.Services.AddSingleton(new SupervisorOptions(Path.GetFullPath(trayExecutable), () => store.Load().Unattended));
    builder.Services.AddSingleton<SessionSupervisor>();
    builder.Services.AddHostedService<SupervisorService>();
    builder.Services.AddSingleton(store);
    builder.Services.AddHostedService<Task1.Agent.Updates.AgentUpdater>();
}
else
{
    // Headless agent without a desktop (web in headless mode, files, databases, mail, REST); used
    // for development and tests: dotnet run -- --settings <path to agent.json>
    var store = settingsPath is null ? AgentSettingsStore.ForMachine() : new AgentSettingsStore(Path.GetFullPath(settingsPath));
    builder.Services.AddTask1AgentHost(store);
    builder.Services.AddHostedService<Worker>();
}

builder.Build().Run();
return 0;
