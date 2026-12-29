using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace Botream.Agent.Hosting;

/// <summary>
/// Which browser extensions may connect to the agent's local endpoint (<see cref="WebCaptureBridge"/>).
/// An installed agent knows the Botream extension's id (HKLM\SOFTWARE\Botream\Agent\ExtensionId,
/// written by the installer) and accepts only it, plus ids an administrator adds to
/// <c>AllowedExtensionIds</c> (separated by ;) for an unpacked development build. Without either
/// (a development agent) any extension origin is accepted.
/// </summary>
/// <remarks>
/// The Origin header proves little against a program on the same machine, which can send any
/// header: the check keeps other extensions out, not local software (see architecture.md).
/// </remarks>
public static partial class ExtensionOrigins
{
    private const string AgentKey = @"SOFTWARE\Botream\Agent";

    /// <summary>The ids of the installed agent; empty when none is configured.</summary>
    public static IReadOnlySet<string> FromRegistry()
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(AgentKey);
            foreach (var name in new[] { "ExtensionId", "AllowedExtensionIds" })
            {
                if (key?.GetValue(name) is not string value) continue;
                foreach (var id in value.Split([';', ',', ' '], StringSplitOptions.RemoveEmptyEntries))
                {
                    if (IdPattern().IsMatch(id.ToLowerInvariant())) ids.Add(id.ToLowerInvariant());
                }
            }
        }
        catch (Exception exception) when (exception is System.Security.SecurityException or UnauthorizedAccessException or IOException)
        {
            // Unreadable: treated as not configured.
        }
        return ids;
    }

    /// <summary>Whether <paramref name="origin"/> (the WebSocket Origin header) is an allowed extension.</summary>
    public static bool IsAllowed(string origin, IReadOnlySet<string> allowedIds)
    {
        const string prefix = "chrome-extension://";
        if (!origin.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        var id = origin[prefix.Length..].TrimEnd('/').ToLowerInvariant();
        if (!IdPattern().IsMatch(id)) return false;
        return allowedIds.Count == 0 || allowedIds.Contains(id);
    }

    /// <summary>Chrome extension ids: 32 letters a to p.</summary>
    [GeneratedRegex("^[a-p]{32}$")]
    private static partial Regex IdPattern();
}
