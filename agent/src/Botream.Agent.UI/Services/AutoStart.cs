using Microsoft.Win32;

namespace Botream.Agent.UI.Services;

/// <summary>Starts the tray app when the user signs in (HKCU Run key, no admin rights needed).</summary>
public static class AutoStart
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string ValueName = "Botream Agent";
    /// <summary>Values written under the product's earlier names.</summary>
    private static readonly string[] LegacyValueNames = ["Robira Agent", "Task1 Agent"];

    public static void Apply(bool enabled)
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey, writable: true);
        if (key is null) return;
        foreach (var legacy in LegacyValueNames) key.DeleteValue(legacy, throwOnMissingValue: false);
        var executable = Environment.ProcessPath;
        // `dotnet run` hosts are not worth registering; only the real executable is.
        if (enabled && executable is not null && executable.EndsWith("Botream.Agent.UI.exe", StringComparison.OrdinalIgnoreCase))
        {
            key.SetValue(ValueName, $"\"{executable}\"");
        }
        else if (!enabled)
        {
            key.DeleteValue(ValueName, throwOnMissingValue: false);
        }
    }
}
