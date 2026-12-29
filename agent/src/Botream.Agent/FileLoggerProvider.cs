using Botream.Agent.Hosting;

namespace Botream.Agent;

/// <summary>
/// Daily log files for the service (<c>%ProgramData%\Botream\logs\agent-service-yyyyMMdd.log</c>,
/// kept 14 days), so support can read what happened without the Event Viewer.
/// </summary>
public sealed class FileLoggerProvider : ILoggerProvider
{
    private static readonly TimeSpan Retention = TimeSpan.FromDays(14);
    private readonly string _folder;
    private readonly object _gate = new();
    private string? _currentDay;

    public FileLoggerProvider(string folder)
    {
        _folder = folder;
        // The service's logs: SYSTEM and Administrators only, like the rest it keeps there.
        if (string.Equals(Path.GetFullPath(folder), Path.GetFullPath(DefaultFolder), StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                MachineDataFolder.CreateProtected(folder);
                return;
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                // Logging must never stop the service: a plain folder then.
            }
        }
        Directory.CreateDirectory(folder);
    }

    public static string DefaultFolder =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Botream", "logs");

    public ILogger CreateLogger(string categoryName) => new FileLogger(this, categoryName);

    public void Dispose()
    {
    }

    private void Write(LogLevel level, string category, string message, Exception? exception)
    {
        var now = DateTime.Now;
        var line = $"{now:yyyy-MM-dd HH:mm:ss.fff} [{Short(level)}] {category.Split('.')[^1]}: {message}";
        if (exception is not null) line += Environment.NewLine + exception;
        lock (_gate)
        {
            try
            {
                var day = now.ToString("yyyyMMdd");
                if (day != _currentDay)
                {
                    _currentDay = day;
                    DeleteOldFiles(now);
                }
                File.AppendAllText(Path.Combine(_folder, $"agent-service-{day}.log"), line + Environment.NewLine);
            }
            catch (IOException)
            {
                // Logging must never stop the service.
            }
        }
    }

    private void DeleteOldFiles(DateTime now)
    {
        foreach (var file in Directory.EnumerateFiles(_folder, "agent-service-*.log"))
        {
            if (now - File.GetLastWriteTime(file) > Retention) File.Delete(file);
        }
    }

    private static string Short(LogLevel level) => level switch
    {
        LogLevel.Trace => "TRC",
        LogLevel.Debug => "DBG",
        LogLevel.Information => "INF",
        LogLevel.Warning => "WRN",
        LogLevel.Error => "ERR",
        _ => "CRT",
    };

    private sealed class FileLogger(FileLoggerProvider provider, string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Information;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (IsEnabled(logLevel)) provider.Write(logLevel, category, formatter(state, exception), exception);
        }
    }
}
