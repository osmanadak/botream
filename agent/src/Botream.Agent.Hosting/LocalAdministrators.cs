using System.Runtime.InteropServices;
using System.Security.Principal;

namespace Botream.Agent.Hosting;

/// <summary>The direct members of this machine's Administrators group (NetLocalGroupGetMembers).</summary>
public static class LocalAdministrators
{
    private static readonly SecurityIdentifier Administrators = new(WellKnownSidType.BuiltinAdministratorsSid, null);

    /// <summary>Whether <paramref name="sid"/> is a direct member (an administrator's own account).</summary>
    public static bool Contains(SecurityIdentifier sid) => Members().Contains(sid);

    public static IReadOnlyCollection<SecurityIdentifier> Members()
    {
        var members = new List<SecurityIdentifier>();
        string group;
        try
        {
            // Localized ("Administratoren"): looked up by its well-known SID.
            group = Administrators.Translate(typeof(NTAccount)).Value.Split('\\')[^1];
        }
        catch (IdentityNotMappedException)
        {
            return members;
        }
        if (NetLocalGroupGetMembers(null, group, 0, out var buffer, -1, out var read, out _, IntPtr.Zero) != 0) return members;
        try
        {
            var size = Marshal.SizeOf<IntPtr>();
            for (var i = 0; i < read; i++)
            {
                var sidPointer = Marshal.ReadIntPtr(buffer, i * size);
                if (sidPointer != IntPtr.Zero) members.Add(new SecurityIdentifier(sidPointer));
            }
        }
        finally
        {
            NetApiBufferFree(buffer);
        }
        return members;
    }

    [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
    private static extern int NetLocalGroupGetMembers(string? serverName, string localGroupName, int level, out IntPtr buffer, int preferredMaxLength, out int entriesRead, out int totalEntries, IntPtr resumeHandle);

    [DllImport("netapi32.dll")]
    private static extern int NetApiBufferFree(IntPtr buffer);
}
