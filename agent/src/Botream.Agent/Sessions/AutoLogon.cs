using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using static Botream.Agent.Sessions.NativeMethods;

namespace Botream.Agent.Sessions;

/// <summary>Result of <see cref="AutoLogon.Status"/>.</summary>
public sealed record AutoLogonStatus(bool Enabled, string? User, bool PasswordStored);

/// <summary>
/// Automatic Windows sign-in for unattended robot machines, the way Sysinternals Autologon does
/// it: the password is kept as the LSA secret "DefaultPassword" (encrypted by Windows, readable
/// only by SYSTEM), never in the registry. Needs administrator rights.
/// </summary>
public static class AutoLogon
{
    private const string WinlogonKey = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";
    private const string PasswordLessKey = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device";
    private const string SecretName = "DefaultPassword";

    /// <summary>Splits DOMAIN\user, user@domain or a plain (local) user name.</summary>
    public static (string User, string Domain) ParseAccount(string account)
    {
        account = account.Trim();
        var slash = account.IndexOf('\\');
        if (slash >= 0)
        {
            var domain = account[..slash];
            return (account[(slash + 1)..], domain is "" or "." ? Environment.MachineName : domain);
        }
        // user@domain: Windows accepts the UPN as the user name with an empty domain.
        return account.Contains('@') ? (account, string.Empty) : (account, Environment.MachineName);
    }

    /// <summary>Checks the password with an interactive logon, so a typo is caught now and not at the next boot.</summary>
    public static void VerifyCredentials(string user, string domain, string password)
    {
        if (!LogonUserW(user, domain.Length == 0 ? null : domain, password, Logon32LogonInteractive, Logon32ProviderDefault, out var token))
        {
            var error = Marshal.GetLastWin32Error();
            throw new Win32Exception(error, $"Windows did not accept the sign-in: {new Win32Exception(error).Message}");
        }
        CloseHandle(token);
    }

    public static void Enable(string user, string domain, string password)
    {
        VerifyCredentials(user, domain, password);
        StoreSecret(password);
        using (var winlogon = Registry.LocalMachine.CreateSubKey(WinlogonKey, writable: true))
        {
            winlogon.SetValue("AutoAdminLogon", "1");
            winlogon.SetValue("DefaultUserName", user);
            winlogon.SetValue("DefaultDomainName", domain);
            // Sign in again automatically after someone signs the robot out.
            winlogon.SetValue("ForceAutoLogon", "1");
            // A plain-text password left by other tools, and a counter that would switch this off.
            winlogon.DeleteValue("DefaultPassword", throwOnMissingValue: false);
            winlogon.DeleteValue("AutoLogonCount", throwOnMissingValue: false);
        }
        // "Only allow Windows Hello sign-in" hides password sign-in, which automatic sign-in needs.
        using var passwordLess = Registry.LocalMachine.CreateSubKey(PasswordLessKey, writable: true);
        passwordLess.SetValue("DevicePasswordLessBuildVersion", 0, RegistryValueKind.DWord);
    }

    public static void Disable()
    {
        using (var winlogon = Registry.LocalMachine.CreateSubKey(WinlogonKey, writable: true))
        {
            winlogon.SetValue("AutoAdminLogon", "0");
            winlogon.DeleteValue("ForceAutoLogon", throwOnMissingValue: false);
            winlogon.DeleteValue("DefaultPassword", throwOnMissingValue: false);
        }
        StoreSecret(null);
    }

    public static AutoLogonStatus Status()
    {
        using var winlogon = Registry.LocalMachine.OpenSubKey(WinlogonKey);
        var enabled = winlogon?.GetValue("AutoAdminLogon") as string == "1";
        var user = winlogon?.GetValue("DefaultUserName") as string;
        var domain = winlogon?.GetValue("DefaultDomainName") as string;
        var account = string.IsNullOrEmpty(user) ? null : string.IsNullOrEmpty(domain) ? user : $"{domain}\\{user}";
        return new AutoLogonStatus(enabled, account, HasSecret());
    }

    private static void StoreSecret(string? password)
    {
        var policy = OpenPolicy(PolicyCreateSecret);
        var name = ToLsaString(SecretName);
        var data = password is null ? (LsaUnicodeString?)null : ToLsaString(password);
        var dataPointer = IntPtr.Zero;
        try
        {
            if (data is { } value)
            {
                dataPointer = Marshal.AllocHGlobal(Marshal.SizeOf<LsaUnicodeString>());
                Marshal.StructureToPtr(value, dataPointer, false);
            }
            // A null value deletes the secret.
            var status = LsaStorePrivateData(policy, ref name, dataPointer);
            if (status != 0 && !(password is null && LsaNtStatusToWinError(status) == 2)) throw new Win32Exception(LsaNtStatusToWinError(status));
        }
        finally
        {
            if (dataPointer != IntPtr.Zero) Marshal.FreeHGlobal(dataPointer);
            if (data is { } value) ZeroAndFree(value);
            Marshal.FreeHGlobal(name.Buffer);
            LsaClose(policy);
        }
    }

    private static bool HasSecret()
    {
        IntPtr policy;
        try
        {
            policy = OpenPolicy(PolicyGetPrivateInformation);
        }
        catch (Win32Exception)
        {
            return false;
        }
        var name = ToLsaString(SecretName);
        try
        {
            if (LsaRetrievePrivateData(policy, ref name, out var data) != 0) return false;
            // Only whether it exists is reported; the password itself is not read.
            var secret = Marshal.PtrToStructure<LsaUnicodeString>(data);
            var present = secret.Length > 0;
            if (secret.Buffer != IntPtr.Zero)
            {
                for (var i = 0; i < secret.Length; i++) Marshal.WriteByte(secret.Buffer, i, 0);
            }
            LsaFreeMemory(data);
            return present;
        }
        finally
        {
            Marshal.FreeHGlobal(name.Buffer);
            LsaClose(policy);
        }
    }

    private static IntPtr OpenPolicy(uint access)
    {
        var attributes = new LsaObjectAttributes { Length = Marshal.SizeOf<LsaObjectAttributes>() };
        var status = LsaOpenPolicy(IntPtr.Zero, ref attributes, access, out var policy);
        if (status != 0) throw new Win32Exception(LsaNtStatusToWinError(status));
        return policy;
    }

    private static LsaUnicodeString ToLsaString(string value) => new()
    {
        Buffer = Marshal.StringToHGlobalUni(value),
        Length = (ushort)(value.Length * 2),
        MaximumLength = (ushort)((value.Length + 1) * 2),
    };

    private static void ZeroAndFree(LsaUnicodeString value)
    {
        for (var i = 0; i < value.MaximumLength; i++) Marshal.WriteByte(value.Buffer, i, 0);
        Marshal.FreeHGlobal(value.Buffer);
    }
}
