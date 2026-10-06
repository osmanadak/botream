using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Execution;

namespace Task1.Agent.Hosting;

public static class ServiceCollectionExtensions
{
    /// <summary>
    /// The execution engine plus everything needed to take tasks from the server: settings,
    /// connection, execution host and the runtask resolver for server-sent task bundles.
    /// </summary>
    public static IServiceCollection AddTask1AgentHost(this IServiceCollection services, AgentSettingsStore settingsStore)
    {
        services.TryAddSingleton<ITaskResolver, ExecutionScopeTaskResolver>();
        services.TryAddSingleton<ICredentialProvider, ServerCredentialProvider>();
        services.TryAddSingleton<IWorkQueueClient, ServerWorkQueueClient>();
        services.TryAddSingleton<IAiClient, ServerAiClient>();
        services.TryAddSingleton<ITaskControlClient, ServerTaskControlClient>();
        services.AddTask1Execution();
        services.AddSingleton(settingsStore);
        services.AddSingleton<AgentActivityLog>();
        services.AddSingleton<ExecutionHost>();
        // Started only by hosts in the user's session (the tray app): Chrome runs there.
        services.TryAddSingleton<IRobotBrowserPicker, Task1.Agent.Automation.Web.RobotBrowserPicker>();
        services.AddSingleton<WebCaptureBridge>();
        services.AddSingleton<AgentConnection>();
        return services;
    }
}
