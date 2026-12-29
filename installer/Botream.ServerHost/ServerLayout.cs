using Microsoft.Win32;

namespace Botream.ServerHost;

/// <summary>
/// Where the installed pieces are: <c>node\node.exe</c>, <c>server\dist\index.js</c> and
/// <c>web\</c> next to this exe; settings, logs and secrets under <c>%ProgramData%\Botream\Server</c>
/// (not <c>%ProgramData%\Botream</c> itself, which an agent on the same machine uses).
/// </summary>
public sealed record ServerLayout(string NodeExe, string EntryScript, string WebRoot, string DataDir, int Port)
{
    public const string ServiceName = "BotreamServer";

    /// <summary>Written by the installer (the port chosen during setup).</summary>
    public const string RegistryKey = @"SOFTWARE\Botream\Server";

    public const int DefaultPort = 3000;

    public string LogDir => Path.Combine(DataDir, "logs");

    public static ServerLayout FromInstallation()
    {
        var baseDir = AppContext.BaseDirectory;
        var programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        var dataDir = Path.Combine(programData, "Botream", "Server");
        PutAsideUntrustedSettings(dataDir);
        foreach (var legacy in new[] { "Robira", "Task1" }) AdoptLegacyData(Path.Combine(programData, legacy, "Server"), dataDir);
        return new ServerLayout(
            Path.Combine(baseDir, "node", "node.exe"),
            Path.Combine(baseDir, "server", "dist", "index.js"),
            Path.Combine(baseDir, "web"),
            dataDir,
            ReadPort());
    }

    /// <summary>
    /// Settings and secrets written under the product's earlier names (Robira, Task1) are moved to the new
    /// folder once, so an upgraded server keeps its database connection and encryption keys.
    /// </summary>
    private static void AdoptLegacyData(string legacyDir, string dataDir)
    {
        var settings = Path.Combine(dataDir, "server.json");
        var legacySettings = Path.Combine(legacyDir, "server.json");
        if (File.Exists(settings) || !File.Exists(legacySettings)) return;
        // Anyone may create those old folders: only settings the server or an administrator wrote
        // are taken (a planted server.json would bring its own sign-in secret).
        if (!TrustedFiles.IsTrustedOwner(legacySettings)) return;
        try
        {
            Directory.CreateDirectory(dataDir);
            foreach (var file in Directory.GetFiles(legacyDir))
            {
                var target = Path.Combine(dataDir, Path.GetFileName(file));
                if (File.Exists(target) || !TrustedFiles.IsTrustedOwner(file)) continue;
                File.Move(file, target);
                TrustedFiles.InheritFromFolder(new FileInfo(target));
            }
            foreach (var folder in Directory.GetDirectories(legacyDir))
            {
                var target = Path.Combine(dataDir, Path.GetFileName(folder));
                if (Directory.Exists(target) || !TrustedFiles.IsTrustedOwner(folder)) continue;
                Directory.Move(folder, target);
                TrustedFiles.InheritFromFolder(new DirectoryInfo(target));
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            // Left in place: the server then starts its first-run setup, as on a fresh machine.
        }
    }

    /// <summary>
    /// A server.json someone other than the server, SYSTEM or an administrator created (for example
    /// in a Server folder made before the installer protected it) is renamed, so its secrets are not used.
    /// </summary>
    private static void PutAsideUntrustedSettings(string dataDir)
    {
        var settings = Path.Combine(dataDir, "server.json");
        try
        {
            if (File.Exists(settings) && !TrustedFiles.IsTrustedOwner(settings))
            {
                File.Move(settings, settings + $".untrusted-{DateTime.Now:yyyyMMddHHmmss}");
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // Then it stays; the server's own checks apply.
        }
    }

    private static int ReadPort()
    {
        // Before the installer writes the new key, an upgraded machine still has the earlier one.
        using var key = Registry.LocalMachine.OpenSubKey(RegistryKey) ?? Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Robira\Server");
        return key?.GetValue("Port") switch
        {
            int port when port is > 0 and < 65536 => port,
            string text when int.TryParse(text, out var port) && port is > 0 and < 65536 => port,
            _ => DefaultPort,
        };
    }
}
