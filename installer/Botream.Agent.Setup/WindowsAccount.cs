using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace Botream.Agent.Setup
{
    /// <summary>Checks the robot account before automatic sign-in is set up (same rules as Botream.Agent.exe autologon).</summary>
    internal static class WindowsAccount
    {
        private const int LogonInteractive = 2;
        private const int ProviderDefault = 0;

        /// <summary>DOMAIN\user, .\user, user@domain or user.</summary>
        public static void Parse(string account, out string user, out string? domain)
        {
            account = account.Trim();
            var slash = account.IndexOf('\\');
            if (slash >= 0)
            {
                user = account.Substring(slash + 1);
                var prefix = account.Substring(0, slash);
                domain = prefix.Length == 0 || prefix == "." ? Environment.MachineName : prefix;
                return;
            }
            user = account;
            domain = account.Contains("@") ? null : Environment.MachineName;
        }

        /// <summary>Null when Windows accepts the sign-in, otherwise why not.</summary>
        public static string? Verify(string account, string password)
        {
            Parse(account, out var user, out var domain);
            if (user.Length == 0) return "Enter the Windows account the robot signs in with.";
            if (!LogonUserW(user, domain, password, LogonInteractive, ProviderDefault, out var token))
            {
                return $"Windows did not accept the sign-in for {account}: {new Win32Exception(Marshal.GetLastWin32Error()).Message}";
            }
            CloseHandle(token);
            return null;
        }

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool LogonUserW(string userName, string? domain, string password, int logonType, int logonProvider, out IntPtr token);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CloseHandle(IntPtr handle);
    }
}
