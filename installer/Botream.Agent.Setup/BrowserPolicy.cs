using System;
using System.Linq;
using Microsoft.Win32;

namespace Botream.Agent.Setup
{
    /// <summary>
    /// Installs the Botream extension in Chrome and Edge through their ExtensionInstallForcelist
    /// policy ("id;update URL" in numbered values). Values of other extensions are left alone.
    /// </summary>
    internal static class BrowserPolicy
    {
        public const string Chrome = @"SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist";
        public const string Edge = @"SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist";

        private static readonly string[] PolicyKeys = { Chrome, Edge };

        /// <summary>
        /// Ids of extension keys no longer used (the key before 0.1.10 was exposed). Installing or
        /// removing the agent takes them out of the policies, so browsers drop the old extension.
        /// </summary>
        public static readonly string[] RetiredExtensionIds = { "knkljfdmgidmlglompdlhdadajkonodp" };

        /// <summary>Takes the retired Botream extensions out of the policies.</summary>
        public static void RemoveRetired()
        {
            foreach (var id in RetiredExtensionIds) Remove(id);
        }

        /// <summary>Adds the extension to one browser's policy (<see cref="Chrome"/> or <see cref="Edge"/>).</summary>
        public static void Add(string policy, string extensionId, string updateUrl)
        {
            var entry = $"{extensionId};{updateUrl}";
            using var key = Registry.LocalMachine.CreateSubKey(policy, writable: true);
            var ours = key.GetValueNames().Where(name => IsOurs(key, name, extensionId)).ToList();
            if (ours.Count > 0)
            {
                // Reinstall: keep the slot, refresh the update URL.
                key.SetValue(ours[0], entry, RegistryValueKind.String);
                return;
            }
            var next = 1;
            while (key.GetValue(next.ToString()) is not null) next++;
            key.SetValue(next.ToString(), entry, RegistryValueKind.String);
        }

        /// <summary>Takes the extension out of both browsers' policies.</summary>
        public static void Remove(string extensionId)
        {
            foreach (var path in PolicyKeys) Remove(path, extensionId);
        }

        /// <summary>Takes the extension out of one browser's policy.</summary>
        public static void Remove(string policy, string extensionId)
        {
            using (var key = Registry.LocalMachine.OpenSubKey(policy, writable: true))
            {
                if (key is null) return;
                foreach (var name in key.GetValueNames().Where(name => IsOurs(key, name, extensionId)).ToList()) key.DeleteValue(name);
            }
            // Empty policy keys left behind make browsers say they are "managed by your organization".
            DeleteIfEmpty(policy);
            DeleteIfEmpty(policy.Substring(0, policy.LastIndexOf('\\')));
        }

        private static void DeleteIfEmpty(string path)
        {
            using (var key = Registry.LocalMachine.OpenSubKey(path))
            {
                if (key is null || key.ValueCount > 0 || key.SubKeyCount > 0) return;
            }
            Registry.LocalMachine.DeleteSubKey(path, throwOnMissingSubKey: false);
        }

        private static bool IsOurs(RegistryKey key, string name, string extensionId) =>
            key.GetValue(name) is string value && value.StartsWith(extensionId + ";", StringComparison.OrdinalIgnoreCase);
    }
}
