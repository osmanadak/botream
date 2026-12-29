using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;

namespace Botream.Server.Setup
{
    /// <summary>
    /// Who wrote a settings file: SYSTEM, the server's account (LocalService), the Administrators group
    /// or one of its members, or the Windows installer (as Botream.ServerHost.TrustedFiles). Anything
    /// else may have been planted by a standard user, who can create files in %ProgramData%.
    /// </summary>
    internal static class TrustedFiles
    {
        private static readonly SecurityIdentifier[] Trusted =
        {
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            new SecurityIdentifier(WellKnownSidType.LocalServiceSid, null),
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            new SecurityIdentifier("S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"),
        };

        public static bool IsTrustedOwner(string path)
        {
            try
            {
                var owner = (Directory.Exists(path)
                    ? Directory.GetAccessControl(path, AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier))
                    : File.GetAccessControl(path, AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier))) as SecurityIdentifier;
                return owner is not null && (Trusted.Contains(owner) || IsLocalAdministrator(owner));
            }
            catch (Exception exception) when (exception is IOException || exception is UnauthorizedAccessException || exception is InvalidOperationException)
            {
                return false;
            }
        }

        /// <summary>A moved file or folder drops the rules it brought and takes its new folder's.</summary>
        public static void InheritFromFolder(string path, bool isFolder)
        {
            if (isFolder)
            {
                var security = new DirectorySecurity();
                security.SetAccessRuleProtection(false, false);
                Directory.SetAccessControl(path, security);
            }
            else
            {
                var security = new FileSecurity();
                security.SetAccessRuleProtection(false, false);
                File.SetAccessControl(path, security);
            }
        }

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
    }
}
