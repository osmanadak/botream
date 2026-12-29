using System.Security.AccessControl;
using System.Security.Principal;

namespace Botream.Agent.Hosting;

/// <summary>
/// Access rules of %ProgramData%\Botream, where the installed agent keeps the machine's identity
/// (agent.json), its logs and downloaded updates. The BotreamAgent service runs as LocalSystem and
/// trusts what it reads there (the server address it downloads updates from), so standard users
/// may read the settings the tray app needs but must never create or change files in it. The
/// agent's identity (<see cref="ProtectedIdentityFile"/>) is not even readable by them: the tray app
/// gets it from the service.
/// </summary>
public static class MachineDataFolder
{
    /// <summary>
    /// Where agent 0.1.9 kept the secret the server issues, writable by signed-in users; the service
    /// moves it into the identity file at its next start.
    /// </summary>
    public const string AgentSecretFileName = "agent-secret.dat";

    private static readonly SecurityIdentifier LocalSystem = new(WellKnownSidType.LocalSystemSid, null);
    private static readonly SecurityIdentifier Administrators = new(WellKnownSidType.BuiltinAdministratorsSid, null);
    private static readonly SecurityIdentifier Users = new(WellKnownSidType.BuiltinUsersSid, null);
    private static readonly SecurityIdentifier TrustedInstaller = new("S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464");

    /// <summary>Subfolders with access rules of their own (the Botream server's data, the updater's downloads).</summary>
    private static readonly string[] OwnRules = ["Server", "updates"];

    /// <summary>Only an elevated process (the service, the installer) may hand ownership to Administrators.</summary>
    private static bool IsElevated { get; } = new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);

    public static string Path => System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Botream");

    /// <summary>
    /// Whether <paramref name="path"/> (a file or folder) was created by SYSTEM, the Administrators
    /// group or one of its members, or the Windows installer, so its content can be trusted by the
    /// service. (A domain account that is an administrator only through a domain group counts as
    /// untrusted: its file is put aside and the agent has to be configured again.)
    /// </summary>
    public static bool IsTrustedOwner(string path)
    {
        try
        {
            var owner = Directory.Exists(path)
                ? new DirectoryInfo(path).GetAccessControl(AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier))
                : new FileInfo(path).GetAccessControl(AccessControlSections.Owner).GetOwner(typeof(SecurityIdentifier));
            // An administrator's own account (files an elevated administrator wrote may carry it).
            return owner is SecurityIdentifier sid && (sid == LocalSystem || sid == Administrators || sid == TrustedInstaller || LocalAdministrators.Contains(sid));
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            return false;
        }
    }

    /// <summary>
    /// Run by the service (LocalSystem) at startup: gives the folder its rules (SYSTEM and
    /// Administrators full, Users read), puts aside an agent.json a standard user planted, and closes
    /// the identity files to everyone but SYSTEM and Administrators. Returns what it had to fix, for the log.
    /// </summary>
    public static IReadOnlyList<string> Secure() => Secure(Path);

    /// <summary>The same for another folder (tests).</summary>
    public static IReadOnlyList<string> Secure(string folder)
    {
        var notes = new List<string>();
        var info = new DirectoryInfo(folder);
        if (!info.Exists) info.Create(FolderSecurity(usersRead: true));
        else
        {
            if (!IsTrustedOwner(folder)) notes.Add($"{folder} was not created by an administrator; its access rules were reset");
            Try(notes, folder, () => info.SetAccessControl(FolderSecurity(usersRead: true)));
        }

        foreach (var file in Directory.GetFiles(folder))
        {
            var name = System.IO.Path.GetFileName(file);
            // The identity, and the old secret file until the service moved it there (a standard
            // user wrote that one, as it was meant to be).
            var identityFile = IdentityFiles.Contains(name, StringComparer.OrdinalIgnoreCase);
            var legacySecret = string.Equals(name, AgentSecretFileName, StringComparison.OrdinalIgnoreCase);
            Try(notes, file, () =>
            {
                if (legacySecret || IsTrustedOwner(file))
                {
                    if (identityFile) new FileInfo(file).SetAccessControl(ProtectedIdentityFile.Security());
                    else SetOwnerAndInherit(new FileInfo(file));
                    return;
                }
                // A file a standard user created (before these rules): the service must not act on it.
                var aside = file + $".untrusted-{DateTime.Now:yyyyMMddHHmmss}";
                File.Move(file, aside);
                notes.Add($"{file} was not written by an administrator and was put aside as {System.IO.Path.GetFileName(aside)}; configure the agent again if it held the real settings");
            });
        }

        foreach (var sub in Directory.GetDirectories(folder))
        {
            if (OwnRules.Contains(System.IO.Path.GetFileName(sub), StringComparer.OrdinalIgnoreCase)) continue;
            // logs and anything else the service keeps: SYSTEM and Administrators only.
            Try(notes, sub, () => new DirectoryInfo(sub).SetAccessControl(FolderSecurity(usersRead: false)));
        }
        return notes;
    }

    /// <summary>Files only SYSTEM and Administrators may open.</summary>
    private static readonly string[] IdentityFiles = [ProtectedIdentityFile.FileName, ProtectedIdentityFile.FileName + ".new", AgentSecretFileName];

    private static void Try(List<string> notes, string path, Action action)
    {
        try
        {
            action();
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or InvalidOperationException or PrivilegeNotHeldException)
        {
            notes.Add($"Could not set the access rules of {path}: {exception.Message}");
        }
    }

    /// <summary>A folder only SYSTEM and Administrators can open (the service's logs).</summary>
    public static DirectoryInfo CreateProtected(string path)
    {
        var info = new DirectoryInfo(path);
        if (info.Exists) info.SetAccessControl(FolderSecurity(usersRead: false));
        else info.Create(FolderSecurity(usersRead: false));
        return info;
    }

    /// <summary>SYSTEM and Administrators full control, optionally Users read; nothing inherited from ProgramData.</summary>
    public static DirectorySecurity FolderSecurity(bool usersRead)
    {
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        if (IsElevated) security.SetOwner(Administrators);
        foreach (var sid in new[] { LocalSystem, Administrators })
        {
            security.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        }
        if (usersRead)
        {
            security.AddAccessRule(new FileSystemAccessRule(Users, FileSystemRights.ReadAndExecute,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        }
        return security;
    }

    /// <summary>Owned by Administrators, with only the folder's inherited rules.</summary>
    private static void SetOwnerAndInherit(FileInfo file)
    {
        var security = new FileSecurity();
        security.SetAccessRuleProtection(isProtected: false, preserveInheritance: false);
        if (IsElevated) security.SetOwner(Administrators);
        file.SetAccessControl(security);
    }
}
