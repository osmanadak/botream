using Microsoft.Win32;

namespace Task1.ServerHost;

/// <summary>
/// Where the installed pieces are: <c>node\node.exe</c>, <c>server\dist\index.js</c> and
/// <c>web\</c> next to this exe; settings, logs and secrets under <c>%ProgramData%\Robira\Server</c>
/// (not <c>%ProgramData%\Robira</c> itself, which an agent on the same machine uses).
/// </summary>
public sealed record ServerLayout(string NodeExe, string EntryScript, string WebRoot, string DataDir, int Port)
{
    public const string ServiceName = "RobiraServer";

    /// <summary>Written by the installer (the port chosen during setup).</summary>
    public const string RegistryKey = @"SOFTWARE\Robira\Server";

    public const int DefaultPort = 3000;

    public string LogDir => Path.Combine(DataDir, "logs");

    public static ServerLayout FromInstallation()
    {
        var baseDir = AppContext.BaseDirectory;
        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        var dataDir = Path.Combine(programData, "Robira", "Server");
        AdoptLegacyData(Path.Combine(programData, "Task1", "Server"), dataDir);
        return new ServerLayout(
            Path.Combine(baseDir, "node", "node.exe"),
            Path.Combine(baseDir, "server", "dist", "index.js"),
            Path.Combine(baseDir, "web"),
            dataDir,
            ReadPort());
    }

    /// <summary>
    /// Settings and secrets written under the product's earlier name (Task1) are moved to the new
    /// folder once, so an upgraded server keeps its database connection and encryption keys.
    /// </summary>
    private static void AdoptLegacyData(string legacyDir, string dataDir)
    {
        var settings = Path.Combine(dataDir, "server.json");
        var legacySettings = Path.Combine(legacyDir, "server.json");
        if (File.Exists(settings) || !File.Exists(legacySettings)) return;
        try
        {
            Directory.CreateDirectory(dataDir);
            foreach (var file in Directory.GetFiles(legacyDir))
            {
                var target = Path.Combine(dataDir, Path.GetFileName(file));
                if (!File.Exists(target)) File.Move(file, target);
            }
            foreach (var folder in Directory.GetDirectories(legacyDir))
            {
                var target = Path.Combine(dataDir, Path.GetFileName(folder));
                if (!Directory.Exists(target)) Directory.Move(folder, target);
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // Left in place: the server then starts its first-run setup, as on a fresh machine.
        }
    }

    private static int ReadPort()
    {
        using var key = Registry.LocalMachine.OpenSubKey(RegistryKey);
        return key?.GetValue("Port") switch
        {
            int port when port is > 0 and < 65536 => port,
            string text when int.TryParse(text, out var port) && port is > 0 and < 65536 => port,
            _ => DefaultPort,
        };
    }
}
