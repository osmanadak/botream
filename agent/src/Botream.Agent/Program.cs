using Microsoft.Extensions.Hosting.WindowsServices;
using Botream.Agent;
using Botream.Agent.CommandLine;
using Botream.Agent.Hosting;
using Botream.Agent.Sessions;

// Administration commands (configure, autologon) used by the installer.
if (args.Length > 0 && AgentCommandLine.Handles(args)) return AgentCommandLine.Run(args);

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = AgentInstallation.ServiceName);
var settingsPath = builder.Configuration["settings"];
IReadOnlyList<string> folderNotes = [];

if (WindowsServiceHelpers.IsWindowsService() && settingsPath is null)
{
    // The installed service ("BotreamAgent", LocalSystem, starts at boot): keeps the agent — the tray
    // app — running on the signed-in user's desktop, where desktop and browser automation work.
    // Windows Logs > Application, source "Botream Agent" (warnings, see appsettings.json), and daily files.
    builder.Services.Configure<Microsoft.Extensions.Logging.EventLog.EventLogSettings>(settings => settings.SourceName = "Botream Agent");
    // Before anything is read from it: what the service (LocalSystem) trusts there no standard user may write.
    try
    {
        folderNotes = MachineDataFolder.Secure();
    }
    catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
    {
        folderNotes = [$"Could not set the access rules of {MachineDataFolder.Path}: {exception.Message}"];
    }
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
    // The tray app (a standard user) cannot read the identity file: it asks the service for it.
    builder.Services.AddSingleton((ProtectedIdentityFile)store.Identity!);
    builder.Services.AddHostedService<IdentityPipeServer>();
    builder.Services.AddHostedService<Botream.Agent.Updates.AgentUpdater>();
}
else
{
    // Headless agent without a desktop (web in headless mode, files, databases, mail, REST); used
    // for development and tests: dotnet run -- --settings <path to agent.json>
    var store = settingsPath is null ? AgentSettingsStore.ForMachine() : new AgentSettingsStore(Path.GetFullPath(settingsPath));
    builder.Services.AddBotreamAgentHost(store);
    builder.Services.AddHostedService<Worker>();
}

var app = builder.Build();
var startupLog = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Botream.Agent.DataFolder");
foreach (var note in folderNotes) startupLog.LogWarning("{Note}", note);
app.Run();
return 0;
