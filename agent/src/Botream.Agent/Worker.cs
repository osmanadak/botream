using Botream.Agent.Core.Models;
using Botream.Agent.Hosting;

namespace Botream.Agent;

/// <summary>Keeps the server connection open for the lifetime of the host and mirrors agent activity to the log.</summary>
public sealed class Worker(AgentConnection connection, AgentActivityLog activity, AgentSettingsStore store, ILogger<Worker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        activity.Added += Mirror;
        try
        {
            await connection.StartAsync();
            if (!connection.Settings.IsComplete)
            {
                logger.LogError("Agent settings are incomplete ({Error}). Edit {Path}", connection.LastError, store.FilePath);
            }
            await Task.Delay(Timeout.Infinite, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Host shutting down.
        }
        finally
        {
            activity.Added -= Mirror;
            await connection.StopAsync();
        }
    }

    private void Mirror(AgentActivity entry)
    {
        var level = entry.Level switch
        {
            ExecutionLogLevel.Debug => LogLevel.Debug,
            ExecutionLogLevel.Warning => LogLevel.Warning,
            ExecutionLogLevel.Error => LogLevel.Error,
            _ => LogLevel.Information,
        };
        logger.Log(level, "{Message}", entry.Message);
    }
}
