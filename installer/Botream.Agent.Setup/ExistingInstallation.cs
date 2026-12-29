using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;

namespace Botream.Agent.Setup
{
    /// <summary>
    /// What an earlier installation left on this machine: the agent settings in
    /// %ProgramData%\Botream\agent.json (read by the agent as well, see AgentSettingsStore) and the
    /// automatic sign-in state. Used to pre-fill the wizard on upgrades and reinstalls.
    /// </summary>
    internal sealed class ExistingInstallation
    {
        private static readonly byte[] TokenEntropy = Encoding.UTF8.GetBytes("Task1.Agent.RegistrationToken");
        private static readonly byte[] IdentityEntropy = Encoding.UTF8.GetBytes("Botream.Agent.Identity");

        public string? ServerUrl { get; private set; }

        public string? AgentName { get; private set; }

        public string? MachineKey { get; private set; }

        public bool Unattended { get; private set; }

        /// <summary>The saved registration token (protected for the machine, so any account can read it).</summary>
        public string? Token { get; private set; }

        /// <summary>
        /// The agent already has an identity in %ProgramData%\Botream\identity.dat (agents from 0.1.10
        /// keep it there and forget the token once the server issued their own secret), so it
        /// connects without a token. A wizard that is not elevated cannot read the file (SYSTEM and
        /// Administrators only): there its being there counts.
        /// </summary>
        public bool Registered { get; private set; }

        public bool AutoLogonEnabled { get; private set; }

        public string? AutoLogonUser { get; private set; }

        public static string SettingsPath =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Botream", "agent.json");

        /// <summary>Written by agents installed under the product's earlier name; the agent moves it on first start.</summary>
        private static string LegacySettingsPath =>
            new[] { "Robira", "Task1" }
                .Select(name => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), name, "agent.json"))
                .FirstOrDefault(File.Exists) ?? string.Empty;

        public static ExistingInstallation Read()
        {
            var existing = new ExistingInstallation();
            existing.ReadSettings();
            existing.ReadIdentity();
            existing.ReadAutoLogon();
            return existing;
        }

        private void ReadSettings()
        {
            var path = File.Exists(SettingsPath) ? SettingsPath : LegacySettingsPath;
            if (!File.Exists(path)) return;
            // Settings a standard user wrote (anyone could create files in those folders) do not
            // pre-fill the server: a silent upgrade would write it back with LocalSystem's rights.
            if (!IsTrustedOwner(path)) return;
            try
            {
                using var stream = File.OpenRead(path);
                var stored = (StoredSettings?)new DataContractJsonSerializer(typeof(StoredSettings)).ReadObject(stream);
                if (stored is null) return;
                ServerUrl = Blank(stored.ServerUrl);
                AgentName = Blank(stored.AgentName);
                MachineKey = Blank(stored.MachineKey);
                Unattended = stored.Unattended == true;
                Token = Unprotect(stored.ProtectedToken);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or SerializationException)
            {
                // Unreadable settings are treated as a new installation.
            }
        }

        /// <summary>As ProtectedIdentityFile in the agent (Botream.Agent.Hosting/AgentIdentity.cs).</summary>
        private void ReadIdentity()
        {
            var path = Path.Combine(Path.GetDirectoryName(SettingsPath)!, "identity.dat");
            if (!File.Exists(path)) return;
            try
            {
                var json = ProtectedData.Unprotect(File.ReadAllBytes(path), IdentityEntropy, DataProtectionScope.LocalMachine);
                using var stream = new MemoryStream(json);
                var stored = (StoredIdentity?)new DataContractJsonSerializer(typeof(StoredIdentity)).ReadObject(stream);
                if (stored is null) return;
                MachineKey = Blank(stored.MachineKey) ?? MachineKey;
                Token = Blank(stored.Token) ?? Token;
                Registered = Blank(stored.Secret) is not null || Blank(stored.Token) is not null;
            }
            catch (Exception exception) when (exception is UnauthorizedAccessException or IOException)
            {
                Registered = true;
            }
            catch (Exception exception) when (exception is CryptographicException or SerializationException)
            {
                // Copied from another machine or damaged: the agent has to be registered again.
            }
        }

        private void ReadAutoLogon()
        {
            using var winlogon = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon");
            AutoLogonEnabled = winlogon?.GetValue("AutoAdminLogon") as string == "1";
            var user = winlogon?.GetValue("DefaultUserName") as string;
            var domain = winlogon?.GetValue("DefaultDomainName") as string;
            if (!string.IsNullOrEmpty(user))
            {
                AutoLogonUser = string.IsNullOrEmpty(domain) || string.Equals(domain, Environment.MachineName, StringComparison.OrdinalIgnoreCase)
                    ? user
                    : $"{domain}\\{user}";
            }
        }

        private static string? Unprotect(string? protectedToken)
        {
            if (string.IsNullOrEmpty(protectedToken)) return null;
            try
            {
                return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(protectedToken), TokenEntropy, DataProtectionScope.LocalMachine));
            }
            catch (Exception exception) when (exception is CryptographicException or FormatException)
            {
                return null;
            }
        }

        /// <summary>Owned by SYSTEM, Administrators or TrustedInstaller (as MachineDataFolder.IsTrustedOwner in the agent).</summary>
        public static bool IsTrustedOwner(string path)
        {
            try
            {
                var owner = File.GetAccessControl(path, AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier)) as SecurityIdentifier;
                return owner is not null
                    && (owner.IsWellKnown(WellKnownSidType.LocalSystemSid)
                        || owner.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid)
                        || owner.Value == "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"
                        || IsLocalAdministrator(owner));
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                return false;
            }
        }

        /// <summary>A direct member of the (localized) Administrators group.</summary>
        private static bool IsLocalAdministrator(SecurityIdentifier sid)
        {
            string group;
            try
            {
                group = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null).Translate(typeof(NTAccount)).Value.Split('\\').Last();
            }
            catch (IdentityNotMappedException)
            {
                return false;
            }
            if (NetLocalGroupGetMembers(null, group, 0, out var buffer, -1, out var read, out _, IntPtr.Zero) != 0) return false;
            try
            {
                for (var i = 0; i < read; i++)
                {
                    var pointer = Marshal.ReadIntPtr(buffer, i * IntPtr.Size);
                    if (pointer != IntPtr.Zero && new SecurityIdentifier(pointer) == sid) return true;
                }
                return false;
            }
            finally
            {
                NetApiBufferFree(buffer);
            }
        }

        [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
        private static extern int NetLocalGroupGetMembers(string? serverName, string localGroupName, int level, out IntPtr buffer, int preferredMaxLength, out int entriesRead, out int totalEntries, IntPtr resumeHandle);

        [DllImport("netapi32.dll")]
        private static extern int NetApiBufferFree(IntPtr buffer);

        private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value!.Trim();

        [DataContract]
        private sealed class StoredSettings
        {
            [DataMember(IsRequired = false)]
            public string? ServerUrl { get; set; }

            [DataMember(IsRequired = false)]
            public string? AgentName { get; set; }

            [DataMember(IsRequired = false)]
            public string? MachineKey { get; set; }

            [DataMember(IsRequired = false)]
            public bool? Unattended { get; set; }

            [DataMember(IsRequired = false)]
            public string? ProtectedToken { get; set; }
        }

        [DataContract]
        private sealed class StoredIdentity
        {
            [DataMember(IsRequired = false)]
            public string? MachineKey { get; set; }

            [DataMember(IsRequired = false)]
            public string? Token { get; set; }

            [DataMember(IsRequired = false)]
            public string? Secret { get; set; }
        }
    }
}
