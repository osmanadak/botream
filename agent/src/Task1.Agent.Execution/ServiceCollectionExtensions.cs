using System.Text;
using Microsoft.Extensions.DependencyInjection;
using Task1.Agent.Execution.Commands;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Execution.Expressions;

namespace Task1.Agent.Execution;

public static class ServiceCollectionExtensions
{
    /// <summary>Registers the execution engine and the built-in command executors.</summary>
    public static IServiceCollection AddTask1Execution(this IServiceCollection services)
    {
        // Allows legacy encodings such as windows-1254 in file commands.
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

        services.AddSingleton<ICommandExecutor, CommentExecutor>();
        services.AddSingleton<ICommandExecutor, LogExecutor>();
        services.AddSingleton<ICommandExecutor, LogToFileExecutor>();
        services.AddSingleton<ICommandExecutor, DelayExecutor>();
        services.AddSingleton<ICommandExecutor, SetExecutor>();
        services.AddSingleton<ICommandExecutor, InputExecutor>();
        services.AddSingleton<ICommandExecutor, OutputExecutor>();
        services.AddSingleton<ICommandExecutor, VariableExecutor>();
        services.AddSingleton(provider => new ConditionEvaluator(provider.GetService<Core.Interfaces.IWindowProbe>()));
        services.AddSingleton<ExecutionEngine>();
        return services;
    }
}
