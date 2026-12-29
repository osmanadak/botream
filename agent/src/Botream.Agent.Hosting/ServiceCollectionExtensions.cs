using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Execution;

namespace Botream.Agent.Hosting;

public static class ServiceCollectionExtensions
{
    /// <summary>
    /// The execution engine plus everything needed to take tasks from the server: settings,
    /// connection, execution host and the runtask resolver for server-sent task bundles.
    /// </summary>
    public static IServiceCollection AddBotreamAgentHost(this IServiceCollection services, AgentSettingsStore settingsStore)
    {
        services.TryAddSingleton<ITaskResolver, ExecutionScopeTaskResolver>();
        services.TryAddSingleton<ICredentialProvider, ServerCredentialProvider>();
        services.TryAddSingleton<IWorkQueueClient, ServerWorkQueueClient>();
        services.TryAddSingleton<IAiClient, ServerAiClient>();
        services.TryAddSingleton<IServerMail, ServerMailClient>();
        services.TryAddSingleton<ITaskControlClient, ServerTaskControlClient>();
        services.TryAddSingleton<IHumanTaskClient, ServerHumanTaskClient>();
        services.AddBotreamExecution();
        services.AddSingleton(settingsStore);
        services.AddSingleton<AgentActivityLog>();
        services.AddSingleton<ExecutionHost>();
        // Started only by hosts in the user's session (the tray app): Chrome runs there.
        services.TryAddSingleton<IRobotBrowserPicker, Botream.Agent.Automation.Web.RobotBrowserPicker>();
        // Only this session's Chrome or Edge, with an extension paired with this agent.
        services.TryAddSingleton<IBridgePeers, BrowserPeers>();
        services.TryAddSingleton(_ => ExtensionPairings.ForCurrentUser());
        services.AddSingleton<WebCaptureBridge>();
        // Triggers: the folders, mailboxes and key combinations the server asks this agent to watch.
        services.TryAddSingleton<Triggers.ITriggerServer, Triggers.ServerTriggerServer>();
        services.AddSingleton(provider => new Triggers.TriggerHost(
            provider.GetRequiredService<Triggers.ITriggerServer>(),
            provider.GetRequiredService<AgentActivityLog>(),
            provider.GetRequiredService<Microsoft.Extensions.Logging.ILogger<Triggers.TriggerHost>>(),
            provider.GetService<Triggers.IHotkeyRegistry>())
        {
            StateFolder = Triggers.TriggerHost.DefaultStateFolder,
        });
        services.AddSingleton<AgentConnection>();
        return services;
    }
}
