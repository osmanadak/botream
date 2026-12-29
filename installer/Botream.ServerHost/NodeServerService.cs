using System.Diagnostics;

namespace Botream.ServerHost;

/// <summary>
/// Keeps the Node.js server running: starts it, restarts it after a crash (with a growing pause
/// so a broken configuration does not spin), and on service stop asks it to shut down cleanly by
/// closing its standard input, killing it only if it does not exit in time.
/// </summary>
public sealed class NodeServerService(ServerLayout layout, ServerLog log) : BackgroundService
{
    private static readonly TimeSpan StopTimeout = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan[] RestartDelays = [TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(30), TimeSpan.FromMinutes(1)];
    /// <summary>A run longer than this counts as healthy: the next crash restarts quickly again.</summary>
    private static readonly TimeSpan StableAfter = TimeSpan.FromMinutes(2);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var failures = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            var started = DateTime.UtcNow;
            int exitCode;
            try
            {
                exitCode = await RunOnceAsync(stoppingToken);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                log.Host($"Could not start the server: {exception.Message}", "error");
                exitCode = -1;
            }
            if (stoppingToken.IsCancellationRequested) break;

            failures = DateTime.UtcNow - started > StableAfter ? 1 : failures + 1;
            var delay = RestartDelays[Math.Min(failures, RestartDelays.Length) - 1];
            log.Host($"The server stopped unexpectedly (exit code {exitCode}); restarting in {delay.TotalSeconds:0} s", "error");
            try
            {
                await Task.Delay(delay, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    /// <summary>Runs the server until it exits or the service stops; returns its exit code.</summary>
    private async Task<int> RunOnceAsync(CancellationToken stoppingToken)
    {
        var start = new ProcessStartInfo(layout.NodeExe)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            WorkingDirectory = Path.GetDirectoryName(layout.EntryScript)!,
        };
        start.ArgumentList.Add(layout.EntryScript);
        start.Environment["NODE_ENV"] = "production";
        start.Environment["PORT"] = layout.Port.ToString(System.Globalization.CultureInfo.InvariantCulture);
        start.Environment["WEB_ROOT"] = layout.WebRoot;
        start.Environment["BOTREAM_STDIN_SHUTDOWN"] = "1";
        start.Environment["BOTREAM_CONFIG"] = Path.Combine(layout.DataDir, "server.json");

        using var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {layout.NodeExe}");
        log.Host($"Server started (process {process.Id}, port {layout.Port})");
        process.OutputDataReceived += (_, line) => { if (line.Data is not null) log.Write(line.Data); };
        process.ErrorDataReceived += (_, line) => { if (line.Data is not null) log.Write(line.Data); };
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();

        try
        {
            await process.WaitForExitAsync(stoppingToken);
            return process.ExitCode;
        }
        catch (OperationCanceledException)
        {
            await StopAsync(process);
            return 0;
        }
    }

    private async Task StopAsync(Process process)
    {
        log.Host("Service stopping: asking the server to shut down");
        try
        {
            process.StandardInput.Close();
            using var timeout = new CancellationTokenSource(StopTimeout);
            await process.WaitForExitAsync(timeout.Token);
            log.Host("Server stopped");
        }
        catch (Exception exception) when (exception is OperationCanceledException or InvalidOperationException or IOException)
        {
            log.Host($"The server did not stop within {StopTimeout.TotalSeconds:0} s; ending it", "warn");
            process.Kill(entireProcessTree: true);
        }
    }
}
