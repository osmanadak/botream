using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Task1.Agent.Hosting;

/// <summary>What the agent needs to connect. <see cref="RegistrationToken"/> is a secret.</summary>
public sealed class AgentSettings
{
    public string ServerUrl { get; set; } = "http://localhost:3000";

    public string AgentName { get; set; } = Environment.MachineName;

    /// <summary>The server's AGENT_REGISTRATION_TOKEN. Stored encrypted (DPAPI) on disk.</summary>
    public string RegistrationToken { get; set; } = string.Empty;

    /// <summary>Identifies this installation to the server; generated once, never shown.</summary>
    public string MachineKey { get; set; } = string.Empty;

    /// <summary>Start the tray app when the user signs in (per-user installs; the service does it otherwise).</summary>
    public bool StartWithWindows { get; set; } = true;

    /// <summary>
    /// Unattended robot machine: Windows signs in automatically, the agent is restarted whenever it
    /// exits, the display is kept on and a disconnected remote session is moved back to the console.
    /// </summary>
    public bool Unattended { get; set; }

    public bool IsComplete =>
        Uri.TryCreate(ServerUrl, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
        && !string.IsNullOrWhiteSpace(AgentName)
        && !string.IsNullOrWhiteSpace(RegistrationToken);

    /// <summary>Whether a connection made with <paramref name="other"/> would differ from one made with these settings.</summary>
    public bool SameConnectionAs(AgentSettings other) =>
        ServerUrl == other.ServerUrl && AgentName == other.AgentName && RegistrationToken == other.RegistrationToken && MachineKey == other.MachineKey;

    public AgentSettings Clone() => (AgentSettings)MemberwiseClone();
}

/// <summary>
/// Reads and writes <see cref="AgentSettings"/> as JSON. The registration token is protected with
/// DPAPI so that only this Windows account (or machine, for the service) can read it.
/// </summary>
public sealed class AgentSettingsStore(string path, DataProtectionScope scope = DataProtectionScope.CurrentUser)
{
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Task1.Agent.RegistrationToken");

    /// <summary>%LOCALAPPDATA%\Botream\agent.json — the tray app's settings.</summary>
    public static AgentSettingsStore ForCurrentUser() =>
        new(Adopted(Environment.SpecialFolder.LocalApplicationData));

    /// <summary>
    /// %ProgramData%\Botream\agent.json — one identity for the whole machine, used by an installed
    /// agent. Written by the service and the installer (administrators); every user of the machine
    /// can read it, which is also why the token is protected for the machine, not for one account.
    /// </summary>
    public static AgentSettingsStore ForMachine() =>
        new(Adopted(Environment.SpecialFolder.CommonApplicationData), DataProtectionScope.LocalMachine);

    /// <summary>
    /// The settings path under the folder; a file written under one of the product's earlier names
    /// (Robira, Task1) is moved there first, so the agent keeps its identity and server across the rename.
    /// </summary>
    private static string Adopted(Environment.SpecialFolder folder)
    {
        var root = Environment.GetFolderPath(folder);
        var path = Path.Combine(root, "Botream", "agent.json");
        var legacy = LegacyFolderNames.Select(name => Path.Combine(root, name, "agent.json")).FirstOrDefault(File.Exists);
        if (!File.Exists(path) && legacy is not null)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.Move(legacy, path);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                // A standard user cannot move the machine file: the service (an administrator) does it.
            }
        }
        return path;
    }

    /// <summary>Folders the product used under its earlier names, newest first.</summary>
    public static readonly string[] LegacyFolderNames = ["Robira", "Task1"];

    public string FilePath => path;

    public bool IsMachineWide => scope == DataProtectionScope.LocalMachine;

    public AgentSettings Load()
    {
        var settings = new AgentSettings();
        if (File.Exists(path))
        {
            var stored = JsonSerializer.Deserialize<StoredSettings>(File.ReadAllText(path)) ?? new StoredSettings();
            settings.ServerUrl = stored.ServerUrl ?? settings.ServerUrl;
            settings.AgentName = stored.AgentName ?? settings.AgentName;
            settings.MachineKey = stored.MachineKey ?? string.Empty;
            settings.StartWithWindows = stored.StartWithWindows ?? settings.StartWithWindows;
            settings.Unattended = stored.Unattended ?? false;
            settings.RegistrationToken = Unprotect(stored.ProtectedToken);
        }
        if (string.IsNullOrEmpty(settings.MachineKey))
        {
            settings.MachineKey = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            try
            {
                Save(settings);
            }
            catch (UnauthorizedAccessException)
            {
                // Machine settings opened by a standard user before the service created them: the
                // key lives in memory until an administrator (or the service) saves the settings.
            }
        }
        return settings;
    }

    public void Save(AgentSettings settings)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var stored = new StoredSettings
        {
            ServerUrl = settings.ServerUrl.Trim(),
            AgentName = settings.AgentName.Trim(),
            MachineKey = settings.MachineKey,
            StartWithWindows = settings.StartWithWindows,
            Unattended = settings.Unattended,
            ProtectedToken = settings.RegistrationToken.Length == 0
                ? null
                : Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(settings.RegistrationToken), Entropy, scope)),
        };
        File.WriteAllText(path, JsonSerializer.Serialize(stored, JsonOptions));
    }

    private string Unprotect(string? protectedToken)
    {
        if (string.IsNullOrEmpty(protectedToken)) return string.Empty;
        try
        {
            return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(protectedToken), Entropy, scope));
        }
        catch (Exception exception) when (exception is CryptographicException or FormatException)
        {
            // Copied from another account or machine: the token has to be entered again.
            return string.Empty;
        }
    }

    private sealed class StoredSettings
    {
        public string? ServerUrl { get; set; }

        public string? AgentName { get; set; }

        public string? MachineKey { get; set; }

        public bool? StartWithWindows { get; set; }

        public bool? Unattended { get; set; }

        public string? ProtectedToken { get; set; }
    }
}
