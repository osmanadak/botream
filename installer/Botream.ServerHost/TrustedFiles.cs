using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;

namespace Botream.ServerHost;

/// <summary>
/// Who wrote a settings file: SYSTEM, the server's own account (LocalService), the Administrators
/// group or one of its members, or the Windows installer. Anything else may have been planted by
/// a standard user (they can create folders and files in %ProgramData%).
/// </summary>
public static class TrustedFiles
{
    private static readonly SecurityIdentifier[] Trusted =
    [
        new(WellKnownSidType.LocalSystemSid, null),
        new(WellKnownSidType.LocalServiceSid, null),
        new(WellKnownSidType.BuiltinAdministratorsSid, null),
        new("S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"),
    ];

    public static bool IsTrustedOwner(string path)
    {
        try
        {
            var owner = Directory.Exists(path)
                ? new DirectoryInfo(path).GetAccessControl(AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier))
                : new FileInfo(path).GetAccessControl(AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier));
            return owner is SecurityIdentifier sid && (Trusted.Contains(sid) || IsLocalAdministrator(sid));
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            return false;
        }
    }

    /// <summary>A moved file or folder drops the rules it brought and takes its new folder's.</summary>
    public static void InheritFromFolder(FileSystemInfo item)
    {
        if (item is DirectoryInfo directory)
        {
            var security = new DirectorySecurity();
            security.SetAccessRuleProtection(isProtected: false, preserveInheritance: false);
            directory.SetAccessControl(security);
        }
        else if (item is FileInfo file)
        {
            var security = new FileSecurity();
            security.SetAccessRuleProtection(isProtected: false, preserveInheritance: false);
            file.SetAccessControl(security);
        }
    }

    private static bool IsLocalAdministrator(SecurityIdentifier sid)
    {
        string group;
        try
        {
            group = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null).Translate(typeof(NTAccount)).Value.Split('\\')[^1];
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
