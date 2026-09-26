using Task1.Agent;
using Task1.Agent.Hosting;

// Headless host: as a Windows service (Session 0) it runs tasks that do not need the desktop
// (web in headless mode, files, databases, mail, REST). The tray app (Task1.Agent.UI) is the
// host for desktop automation. For development: dotnet run -- --settings <path to agent.json>
var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = "Task1 Agent");

var settingsPath = builder.Configuration["settings"];
var store = settingsPath is null ? AgentSettingsStore.ForMachine() : new AgentSettingsStore(Path.GetFullPath(settingsPath));
builder.Services.AddTask1AgentHost(store);
builder.Services.AddHostedService<Worker>();

builder.Build().Run();
