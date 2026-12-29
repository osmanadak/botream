using Botream.ServerHost;

// `Botream.ServerHost.exe open-browser`: run by the installer's last page, as the signed-in user.
if (args is ["open-browser", ..])
{
    await BrowserLauncher.OpenWhenReadyAsync(ServerLayout.FromInstallation().Port);
    return;
}

// Windows service "BotreamServer": runs the Node.js server that the installer put next to this exe.
// Started from a console it runs in the foreground, which helps when diagnosing an installation.
var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = ServerLayout.ServiceName);
builder.Services.AddSingleton(ServerLayout.FromInstallation());
builder.Services.AddSingleton<ServerLog>();
builder.Services.AddHostedService<NodeServerService>();
builder.Build().Run();
