namespace Botream.ServerHost;

/// <summary>
/// The server's output in daily files (<c>logs\server-yyyyMMdd.log</c>), kept for
/// <see cref="RetentionDays"/> days. Lines come from the Node process (JSON from Pino) and from
/// the host itself (start, stop, crashes).
/// </summary>
public sealed class ServerLog(ServerLayout layout)
{
    public const int RetentionDays = 14;

    private readonly object _gate = new();
    private DateOnly _cleanedOn;

    public void Write(string line)
    {
        var today = DateOnly.FromDateTime(DateTime.Now);
        lock (_gate)
        {
            try
            {
                Directory.CreateDirectory(layout.LogDir);
                File.AppendAllText(Path.Combine(layout.LogDir, $"server-{today:yyyyMMdd}.log"), line + Environment.NewLine);
                if (_cleanedOn != today)
                {
                    _cleanedOn = today;
                    DeleteOldFiles();
                }
            }
            catch (IOException)
            {
                // A locked or full disk must not stop the server; the next line tries again.
            }
        }
    }

    /// <summary>A line from the host, in the same JSON shape as the server's own lines.</summary>
    public void Host(string message, string level = "info") =>
        Write(System.Text.Json.JsonSerializer.Serialize(new { level, time = DateTimeOffset.Now.ToUnixTimeMilliseconds(), source = "service", msg = message }));

    private void DeleteOldFiles()
    {
        var cutoff = DateTime.Now.AddDays(-RetentionDays);
        foreach (var file in Directory.EnumerateFiles(layout.LogDir, "server-*.log"))
        {
            if (File.GetLastWriteTime(file) < cutoff) File.Delete(file);
        }
    }
}
