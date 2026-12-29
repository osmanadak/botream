using System.IO;
using System.Windows;
using Botream.Agent.Core.Models;
using Botream.Agent.Hosting;

namespace Botream.Agent.UI.Services;

/// <summary>
/// Picks up machine settings saved by someone else (the elevated settings window, the installer or
/// <c>Botream.Agent.exe configure</c>): reconnects when the connection changed and applies the robot mode.
/// </summary>
public sealed class SettingsFileWatcher(AgentSettingsStore store, AgentConnection connection, AgentActivityLog activity) : IDisposable
{
    private static readonly TimeSpan Settle = TimeSpan.FromMilliseconds(500);
    private FileSystemWatcher? _watcher;
    private Timer? _debounce;

    public void Start()
    {
        var folder = Path.GetDirectoryName(store.FilePath)!;
        if (!Directory.Exists(folder)) return;
        _debounce = new Timer(_ => Reload(), null, Timeout.Infinite, Timeout.Infinite);
        _watcher = new FileSystemWatcher(folder, Path.GetFileName(store.FilePath))
        {
            NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.Size,
        };
        FileSystemEventHandler changed = (_, _) => _debounce.Change(Settle, Timeout.InfiniteTimeSpan);
        _watcher.Changed += changed;
        _watcher.Created += changed;
        _watcher.Renamed += (_, _) => _debounce.Change(Settle, Timeout.InfiniteTimeSpan);
        _watcher.EnableRaisingEvents = true;
    }

    private async void Reload()
    {
        try
        {
            if (await connection.ReloadSettingsAsync())
            {
                var unattended = connection.Settings.Unattended;
                Application.Current?.Dispatcher.Invoke(() => RobotSession.Apply(unattended));
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            // Caught mid-write; the next change event reloads again.
            activity.Add(ExecutionLogLevel.Warning, $"Could not read the changed settings: {exception.Message}");
        }
    }

    public void Dispose()
    {
        _watcher?.Dispose();
        _debounce?.Dispose();
    }
}
