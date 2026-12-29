using System.Text.RegularExpressions;

namespace Botream.Agent.Updates;

/// <summary>Whether a downloaded package may be installed: named for its version and signed by the build.</summary>
public static class UpdatePackageCheck
{
    /// <summary>Why the package (of <paramref name="sha256Hex"/> and <paramref name="sizeBytes"/>) is refused, or null when it is signed.</summary>
    public static string? Problem(AgentInstaller installer, string sha256Hex, long sizeBytes, string publicKeyPem = UpdatePackageSignature.PublicKeyPem)
    {
        if (!Regex.IsMatch(installer.FileName, $@"^Botream-Agent-{Regex.Escape(installer.Version)}\.msi$", RegexOptions.IgnoreCase))
        {
            return $"The update package {installer.FileName} is not named for version {installer.Version}";
        }
        if (string.IsNullOrWhiteSpace(installer.Signature))
        {
            return $"The server offers {installer.FileName} without its signature (.sig): only packages signed by the Botream build are installed";
        }
        return UpdatePackageSignature.Verify(installer.Signature, installer.FileName, installer.Version, sha256Hex, sizeBytes, publicKeyPem)
            ? null
            : $"The signature of {installer.FileName} is not valid: the package was not made by the Botream build, or it was changed";
    }
}
