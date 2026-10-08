using System;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace Task1.Agent.Setup
{
    /// <summary>
    /// What an earlier installation left on this machine: the agent settings in
    /// %ProgramData%\Botream\agent.json (read by the agent as well, see AgentSettingsStore) and the
    /// automatic sign-in state. Used to pre-fill the wizard on upgrades and reinstalls.
    /// </summary>
    internal sealed class ExistingInstallation
    {
        private static readonly byte[] TokenEntropy = Encoding.UTF8.GetBytes("Task1.Agent.RegistrationToken");

        public string? ServerUrl { get; private set; }

        public string? AgentName { get; private set; }

        public string? MachineKey { get; private set; }

        public bool Unattended { get; private set; }

        /// <summary>The saved registration token (protected for the machine, so any account can read it).</summary>
        public string? Token { get; private set; }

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
            existing.ReadAutoLogon();
            return existing;
        }

        private void ReadSettings()
        {
            var path = File.Exists(SettingsPath) ? SettingsPath : LegacySettingsPath;
            if (!File.Exists(path)) return;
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
    }
}
