using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Botream.Agent.Hosting;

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

    /// <summary>
    /// The secret the server issued to this agent when it was first approved (<c>agent:secret</c>),
    /// sent on every connection so that the shared registration token and the machine key alone
    /// cannot pass for this agent. Stored apart from the other settings (see <see cref="MachineDataFolder"/>).
    /// </summary>
    public string AgentSecret { get; set; } = string.Empty;

    /// <summary>
    /// Updates may be downloaded over plain http (the installer's UPDATEOVERHTTP, on by default).
    /// When off, an agent whose server address is http:// does not update itself.
    /// </summary>
    public bool AllowHttpUpdates { get; set; } = true;

    /// <summary>Why the identity could not be read (an installed tray app whose service is not running), or null.</summary>
    public string? IdentityError { get; set; }

    /// <summary>
    /// The server, a name and something that proves the agent: the registration token, or — once the
    /// server issued it and the token was dropped — the agent's own secret.
    /// </summary>
    public bool IsComplete =>
        Uri.TryCreate(ServerUrl, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
        && !string.IsNullOrWhiteSpace(AgentName)
        && (!string.IsNullOrWhiteSpace(RegistrationToken) || !string.IsNullOrWhiteSpace(AgentSecret));

    /// <summary>Whether a connection made with <paramref name="other"/> would differ from one made with these settings.</summary>
    public bool SameConnectionAs(AgentSettings other) =>
        ServerUrl == other.ServerUrl && AgentName == other.AgentName && RegistrationToken == other.RegistrationToken && MachineKey == other.MachineKey && AgentSecret == other.AgentSecret;

    public AgentSettings Clone() => (AgentSettings)MemberwiseClone();
}

/// <summary>
/// Reads and writes <see cref="AgentSettings"/> as JSON. The registration token is protected with
/// DPAPI so that only this Windows account can read it. An installed agent (<see cref="ForMachine"/>)
/// keeps only plain settings in agent.json, readable by every user of the machine; its identity
/// (machine key, token, secret) is in <see cref="ProtectedIdentityFile"/>, which only SYSTEM and
/// Administrators can read, and a standard user's tray app gets it from the service.
/// </summary>
public sealed class AgentSettingsStore
{
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Task1.Agent.RegistrationToken");
    private static readonly byte[] SecretEntropy = Encoding.UTF8.GetBytes("Task1.Agent.AgentSecret");

    private readonly string _path;
    private readonly DataProtectionScope _scope;
    private readonly IAgentIdentityStore? _identity;

    /// <param name="path">agent.json.</param>
    /// <param name="scope">DPAPI scope of a token kept in the file (per user unless the machine's).</param>
    /// <param name="identity">Where the identity lives instead of the file (an installed agent), or null.</param>
    public AgentSettingsStore(string path, DataProtectionScope scope = DataProtectionScope.CurrentUser, IAgentIdentityStore? identity = null)
    {
        _path = path;
        _scope = scope;
        _identity = identity;
    }

    /// <summary>%LOCALAPPDATA%\Botream\agent.json — the tray app's settings.</summary>
    public static AgentSettingsStore ForCurrentUser() =>
        new(Adopted(Environment.SpecialFolder.LocalApplicationData, machine: false));

    /// <summary>
    /// %ProgramData%\Botream\agent.json — one agent for the whole machine, used by an installed
    /// agent. Written by the service and the installer (administrators); every user of the machine
    /// can read it, so it holds no secrets: elevated processes (the service, <c>configure</c>, the
    /// elevated settings window) read the identity file, the user's tray app asks the service.
    /// </summary>
    public static AgentSettingsStore ForMachine() =>
        new(
            Adopted(Environment.SpecialFolder.CommonApplicationData, machine: true),
            DataProtectionScope.LocalMachine,
            IsElevated() ? ProtectedIdentityFile.ForMachine() : new IdentityPipeClient());

    private static bool IsElevated()
    {
        using var identity = System.Security.Principal.WindowsIdentity.GetCurrent();
        return new System.Security.Principal.WindowsPrincipal(identity).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
    }

    /// <summary>
    /// The settings path under the folder; a file written under one of the product's earlier names
    /// (Robira, Task1) is moved there first, so the agent keeps its identity and server across the rename.
    /// For the machine, only a file an administrator wrote: anyone may create those old folders.
    /// </summary>
    private static string Adopted(Environment.SpecialFolder folder, bool machine)
    {
        var root = Environment.GetFolderPath(folder);
        var path = Path.Combine(root, "Botream", "agent.json");
        var legacy = LegacyFolderNames.Select(name => Path.Combine(root, name, "agent.json")).FirstOrDefault(File.Exists);
        if (!File.Exists(path) && legacy is not null && (!machine || MachineDataFolder.IsTrustedOwner(legacy)))
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.Move(legacy, path);
                // The moved file keeps the old folder's rules; it takes those of its new folder.
                if (machine) ResetToInherited(path);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                // A standard user cannot move the machine file: the service (an administrator) does it.
            }
        }
        return path;
    }

    private static void ResetToInherited(string path)
    {
        var security = new System.Security.AccessControl.FileSecurity();
        security.SetAccessRuleProtection(isProtected: false, preserveInheritance: false);
        new FileInfo(path).SetAccessControl(security);
    }

    /// <summary>Folders the product used under its earlier names, newest first.</summary>
    public static readonly string[] LegacyFolderNames = ["Robira", "Task1"];

    public string FilePath => _path;

    /// <summary>Where an installed agent's identity lives (null: in the settings file).</summary>
    public IAgentIdentityStore? Identity => _identity;

    public bool IsMachineWide => _scope == DataProtectionScope.LocalMachine;

    /// <summary>The agent secret of a per-user (or development) agent, next to its settings.</summary>
    public string SecretPath => Path.Combine(Path.GetDirectoryName(_path)!, MachineDataFolder.AgentSecretFileName);

    /// <summary>
    /// Machine settings a standard user wrote (possible before the folder had its access rules) are
    /// not used: they could send the agent, and the service's updates, to another server.
    /// </summary>
    public bool IsUntrusted => IsMachineWide && File.Exists(_path) && !MachineDataFolder.IsTrustedOwner(_path);

    public AgentSettings Load()
    {
        var settings = new AgentSettings();
        var untrusted = IsUntrusted;
        StoredSettings? stored = null;
        if (File.Exists(_path) && !untrusted)
        {
            stored = JsonSerializer.Deserialize<StoredSettings>(File.ReadAllText(_path)) ?? new StoredSettings();
            settings.ServerUrl = stored.ServerUrl ?? settings.ServerUrl;
            settings.AgentName = stored.AgentName ?? settings.AgentName;
            settings.StartWithWindows = stored.StartWithWindows ?? settings.StartWithWindows;
            settings.Unattended = stored.Unattended ?? false;
            settings.AllowHttpUpdates = stored.AllowHttpUpdates ?? true;
        }
        if (_identity is not null)
        {
            LoadIdentity(settings, stored);
            return settings;
        }

        if (stored is not null)
        {
            settings.MachineKey = stored.MachineKey ?? string.Empty;
            settings.RegistrationToken = Unprotect(stored.ProtectedToken, Entropy);
            settings.AgentSecret = LoadSecretFile();
        }
        if (untrusted) return settings;
        if (string.IsNullOrEmpty(settings.MachineKey))
        {
            settings.MachineKey = NewMachineKey();
            try
            {
                Save(settings);
            }
            catch (UnauthorizedAccessException)
            {
                // A file this account may not write: the key lives in memory.
            }
        }
        return settings;
    }

    /// <summary>
    /// The identity of an installed agent. An elevated process also moves what earlier versions kept
    /// in agent.json (machine key, token) and agent-secret.dat (where Users could read them) into
    /// the identity file, and creates the machine key on the first start.
    /// </summary>
    private void LoadIdentity(AgentSettings settings, StoredSettings? stored)
    {
        AgentIdentity identity;
        try
        {
            identity = _identity!.Load();
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or TimeoutException or CryptographicException or JsonException)
        {
            settings.IdentityError = exception.Message;
            return;
        }
        if (_identity is ProtectedIdentityFile file && !IsUntrusted)
        {
            var legacy = stored is null ? AgentIdentity.Empty : new AgentIdentity(stored.MachineKey ?? string.Empty, Unprotect(stored.ProtectedToken, Entropy), LoadSecretFile());
            var merged = new AgentIdentity(
                identity.MachineKey.Length > 0 ? identity.MachineKey : legacy.MachineKey.Length > 0 ? legacy.MachineKey : NewMachineKey(),
                identity.RegistrationToken.Length > 0 || identity.AgentSecret.Length > 0 ? identity.RegistrationToken : legacy.RegistrationToken,
                identity.AgentSecret.Length > 0 ? identity.AgentSecret : legacy.AgentSecret);
            var hasLegacy = stored is { MachineKey: not null } or { ProtectedToken: not null } || File.Exists(SecretPath);
            if (merged != identity || hasLegacy)
            {
                try
                {
                    file.Save(merged);
                    identity = merged;
                    if (hasLegacy) RemoveLegacyIdentity(stored);
                }
                catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
                {
                    settings.IdentityError = exception.Message;
                }
            }
        }
        settings.MachineKey = identity.MachineKey;
        settings.RegistrationToken = identity.RegistrationToken;
        settings.AgentSecret = identity.AgentSecret;
    }

    private void RemoveLegacyIdentity(StoredSettings? stored)
    {
        if (stored is not null && (stored.MachineKey is not null || stored.ProtectedToken is not null))
        {
            stored.MachineKey = null;
            stored.ProtectedToken = null;
            File.WriteAllText(_path, JsonSerializer.Serialize(stored, JsonOptions));
        }
        if (File.Exists(SecretPath)) File.Delete(SecretPath);
    }

    private static string NewMachineKey() => Convert.ToHexString(RandomNumberGenerator.GetBytes(24));

    public void Save(AgentSettings settings)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var previous = File.Exists(_path) && !IsUntrusted ? JsonSerializer.Deserialize<StoredSettings>(File.ReadAllText(_path)) : null;
        var stored = new StoredSettings
        {
            ServerUrl = settings.ServerUrl.Trim(),
            AgentName = settings.AgentName.Trim(),
            StartWithWindows = settings.StartWithWindows,
            Unattended = settings.Unattended,
            AllowHttpUpdates = settings.AllowHttpUpdates,
        };
        // Another server has never issued this secret: it starts without one.
        var otherServer = previous?.ServerUrl is { } previousServer
            && !string.Equals(previousServer.Trim().TrimEnd('/'), stored.ServerUrl.TrimEnd('/'), StringComparison.OrdinalIgnoreCase);
        if (otherServer) settings.AgentSecret = string.Empty;

        if (_identity is not null)
        {
            File.WriteAllText(_path, JsonSerializer.Serialize(stored, JsonOptions));
            // Only an elevated process writes the identity; an empty token box keeps the stored one.
            if (_identity is ProtectedIdentityFile file)
            {
                var current = file.Load();
                file.Save(new AgentIdentity(
                    settings.MachineKey.Length > 0 ? settings.MachineKey : current.MachineKey,
                    settings.RegistrationToken.Length > 0 ? settings.RegistrationToken : current.RegistrationToken,
                    otherServer ? string.Empty : current.AgentSecret));
            }
            return;
        }

        stored.MachineKey = settings.MachineKey;
        stored.ProtectedToken = settings.RegistrationToken.Length == 0
            ? null
            : Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(settings.RegistrationToken), Entropy, _scope));
        File.WriteAllText(_path, JsonSerializer.Serialize(stored, JsonOptions));
        if (otherServer) TrySaveSecretFile(string.Empty);
    }

    /// <summary>
    /// Stores the secret the server issued; from then on it proves the agent, so the registration
    /// token is dropped (re-registering after the server reset the identity needs it again).
    /// </summary>
    public void SaveSecret(string secret)
    {
        if (_identity is not null)
        {
            _identity.StoreSecret(secret);
            return;
        }
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var bytes = secret.Length == 0 ? [] : Encoding.UTF8.GetBytes(Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(secret), SecretEntropy, _scope)));
        File.WriteAllBytes(SecretPath, bytes);
        if (secret.Length > 0 && File.Exists(_path) && JsonSerializer.Deserialize<StoredSettings>(File.ReadAllText(_path)) is { ProtectedToken: not null } stored)
        {
            stored.ProtectedToken = null;
            File.WriteAllText(_path, JsonSerializer.Serialize(stored, JsonOptions));
        }
    }

    private void TrySaveSecretFile(string secret)
    {
        try
        {
            SaveSecret(secret);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // Without the file the agent simply has no secret yet.
        }
    }

    private string LoadSecretFile()
    {
        try
        {
            return File.Exists(SecretPath) ? Unprotect(File.ReadAllText(SecretPath).Trim(), SecretEntropy) : string.Empty;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            return string.Empty;
        }
    }

    private string Unprotect(string? protectedToken, byte[] entropy)
    {
        if (string.IsNullOrEmpty(protectedToken)) return string.Empty;
        try
        {
            return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(protectedToken), entropy, _scope));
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

        [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        public string? MachineKey { get; set; }

        public bool? StartWithWindows { get; set; }

        public bool? Unattended { get; set; }

        public bool? AllowHttpUpdates { get; set; }

        [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        public string? ProtectedToken { get; set; }
    }
}
