using Microsoft.Win32;

namespace Task1.ServerHost;

/// <summary>
/// Where the installed pieces are: <c>node\node.exe</c>, <c>server\dist\index.js</c> and
/// <c>web\</c> next to this exe; settings, logs and secrets under <c>%ProgramData%\Task1\Server</c>
/// (not <c>%ProgramData%\Task1</c> itself, which an agent on the same machine uses).
/// </summary>
public sealed record ServerLayout(string NodeExe, string EntryScript, string WebRoot, string DataDir, int Port)
{
    public const string ServiceName = "Task1Server";

    /// <summary>Written by the installer (the port chosen during setup).</summary>
    public const string RegistryKey = @"SOFTWARE\Task1\Server";

    public const int DefaultPort = 3000;

    public string LogDir => Path.Combine(DataDir, "logs");

    public static ServerLayout FromInstallation()
    {
        var baseDir = AppContext.BaseDirectory;
        var dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Task1", "Server");
        return new ServerLayout(
            Path.Combine(baseDir, "node", "node.exe"),
            Path.Combine(baseDir, "server", "dist", "index.js"),
            Path.Combine(baseDir, "web"),
            dataDir,
            ReadPort());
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
