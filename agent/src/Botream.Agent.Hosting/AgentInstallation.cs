using Microsoft.Win32;

namespace Botream.Agent.Hosting;

/// <summary>
/// The machine-wide installation (Program Files, "BotreamAgent" service), recorded by the installer
/// under HKLM\SOFTWARE\Botream\Agent. A copy started from there uses the machine's settings, so
/// every user of the machine is the same agent to the server.
/// </summary>
public static class AgentInstallation
{
    public const string ServiceName = "BotreamAgent";

    public const string RegistryKey = @"SOFTWARE\Botream\Agent";

    public const string TrayExecutableName = "Botream.Agent.UI.exe";

    /// <summary>The installation folder, or null when the agent is not installed machine-wide.</summary>
    public static string? InstallDir()
    {
        using var key = Registry.LocalMachine.OpenSubKey(RegistryKey);
        return key?.GetValue("InstallDir") is string dir && dir.Length > 0 ? dir : null;
    }

    /// <summary>Whether <paramref name="executablePath"/> is inside the machine-wide installation.</summary>
    public static bool Contains(string? executablePath)
    {
        var dir = InstallDir();
        if (dir is null || executablePath is null) return false;
        var folder = Path.GetDirectoryName(Path.GetFullPath(executablePath));
        return string.Equals(folder?.TrimEnd('\\'), Path.GetFullPath(dir).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
    }
}
