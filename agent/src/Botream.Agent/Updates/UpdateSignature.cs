using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace Botream.Agent.Updates;

/// <summary>
/// Authenticode check of an update package. A code-signed agent installs only packages Windows
/// trusts (WinVerifyTrust) that are signed by the same publisher as itself; an unsigned agent (a
/// build without a code-signing certificate) relies on the SHA-256 from its server alone.
/// </summary>
public static class UpdateSignature
{
    /// <summary>Why <paramref name="package"/> may not be installed, or null when it may.</summary>
    public static string? Check(string? runningExecutable, string package) =>
        Check(runningExecutable is null ? null : Publisher(runningExecutable), package, Publisher);

    /// <summary>The rule, with the signature reader replaceable for tests.</summary>
    public static string? Check(string? agentPublisher, string package, Func<string, string?> publisherOf)
    {
        if (agentPublisher is null) return null;
        var packagePublisher = publisherOf(package);
        if (packagePublisher is null) return $"The update package is not signed with a certificate Windows trusts; this agent is signed by {agentPublisher}";
        return string.Equals(agentPublisher, packagePublisher, StringComparison.OrdinalIgnoreCase)
            ? null
            : $"The update package is signed by {packagePublisher}, not by {agentPublisher} like this agent";
    }

    /// <summary>The subject of the certificate a file is validly signed with, or null when it is not.</summary>
    public static string? Publisher(string path)
    {
        if (!IsTrusted(path)) return null;
        try
        {
#pragma warning disable SYSLIB0057 // The signer of a signed file (no replacement API for Authenticode).
            using var certificate = new X509Certificate2(X509Certificate.CreateFromSignedFile(path));
#pragma warning restore SYSLIB0057
            return certificate.Subject;
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private static bool IsTrusted(string path)
    {
        var file = new WinTrustFileInfo(path);
        var data = new WinTrustData(file);
        try
        {
            var action = WinTrustActionGenericVerifyV2;
            return WinVerifyTrust(IntPtr.Zero, ref action, data) == 0;
        }
        finally
        {
            data.Dispose();
            file.Dispose();
        }
    }

    private static readonly Guid WinTrustActionGenericVerifyV2 = new("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");

    [DllImport("wintrust.dll", ExactSpelling = true, SetLastError = false, CharSet = CharSet.Unicode)]
    private static extern uint WinVerifyTrust(IntPtr hwnd, ref Guid action, WinTrustData data);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private sealed class WinTrustFileInfo : IDisposable
    {
        private readonly uint _structSize = (uint)Marshal.SizeOf<WinTrustFileInfo>();
        private IntPtr _filePath;
        private readonly IntPtr _file = IntPtr.Zero;
        private readonly IntPtr _knownSubject = IntPtr.Zero;

        public WinTrustFileInfo(string path) => _filePath = Marshal.StringToCoTaskMemUni(path);

        public void Dispose()
        {
            if (_filePath == IntPtr.Zero) return;
            Marshal.FreeCoTaskMem(_filePath);
            _filePath = IntPtr.Zero;
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private sealed class WinTrustData : IDisposable
    {
        private readonly uint _structSize = (uint)Marshal.SizeOf<WinTrustData>();
        private readonly IntPtr _policyCallbackData = IntPtr.Zero;
        private readonly IntPtr _sipClientData = IntPtr.Zero;
        private readonly uint _uiChoice = 2; // WTD_UI_NONE
        private readonly uint _revocationChecks = 0; // WTD_REVOKE_NONE (offline robots)
        private readonly uint _unionChoice = 1; // WTD_CHOICE_FILE
        private IntPtr _fileInfo;
        private readonly uint _stateAction = 0;
        private readonly IntPtr _stateData = IntPtr.Zero;
        private readonly IntPtr _urlReference = IntPtr.Zero;
        private readonly uint _provFlags = 0x00000010; // WTD_REVOCATION_CHECK_NONE
        private readonly uint _uiContext = 0;
        private readonly IntPtr _signatureSettings = IntPtr.Zero;

        public WinTrustData(WinTrustFileInfo file)
        {
            _fileInfo = Marshal.AllocCoTaskMem(Marshal.SizeOf<WinTrustFileInfo>());
            Marshal.StructureToPtr(file, _fileInfo, false);
        }

        public void Dispose()
        {
            if (_fileInfo == IntPtr.Zero) return;
            Marshal.FreeCoTaskMem(_fileInfo);
            _fileInfo = IntPtr.Zero;
        }
    }
}
