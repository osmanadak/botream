using System.Security.Cryptography;
using System.Text;

namespace Botream.Agent.Updates;

/// <summary>
/// The signature of an agent installer (<c>Botream-Agent-&lt;version&gt;.msi.sig</c>): ECDSA P-256
/// with SHA-256 over <see cref="Message"/>, IEEE P1363 (r‖s), Base64. Made on the build machine by
/// tools\Botream.UpdateSigner (which compiles this file too); checked by the agent before it runs an
/// update and by the server (server/src/services/agent-update-signature.ts) before it offers one.
/// Without the private key nobody can make a package agents accept, whatever the network or the
/// server's downloads folder holds.
/// </summary>
public static class UpdatePackageSignature
{
    /// <summary>
    /// The public key the build signs with (the private key is in %LOCALAPPDATA%\Botream Build of
    /// the build machine's user, never in the repository). Same as
    /// installer\update-signing-public-key.pem and the server's copy.
    /// </summary>
    public const string PublicKeyPem = """
        -----BEGIN PUBLIC KEY-----
        MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPjU62nYKuChPAvFVDkHxWYPXjRcU
        PuYL6fYGBdYeMfUWVgj99iysTBTM/U8HHntCk4+TXw9QzgT9KFc3amMtQA==
        -----END PUBLIC KEY-----
        """;

    /// <summary>What is signed: the package's name, version, SHA-256 (lowercase hex) and size.</summary>
    public static byte[] Message(string fileName, string version, string sha256Hex, long sizeBytes) =>
        Encoding.UTF8.GetBytes(string.Join('\n',
            "Botream agent update v1",
            $"file: {fileName}",
            $"version: {version}",
            $"sha256: {sha256Hex.ToLowerInvariant()}",
            $"size: {sizeBytes}"));

    /// <summary>The Base64 signature of a package.</summary>
    public static string Sign(ECDsa privateKey, string fileName, string version, string sha256Hex, long sizeBytes) =>
        Convert.ToBase64String(privateKey.SignData(Message(fileName, version, sha256Hex, sizeBytes), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation));

    /// <summary>Whether <paramref name="signatureBase64"/> signs the package with the key in <paramref name="publicKeyPem"/>.</summary>
    public static bool Verify(string? signatureBase64, string fileName, string version, string sha256Hex, long sizeBytes, string publicKeyPem = PublicKeyPem)
    {
        if (string.IsNullOrWhiteSpace(signatureBase64)) return false;
        byte[] signature;
        try
        {
            signature = Convert.FromBase64String(signatureBase64.Trim());
        }
        catch (FormatException)
        {
            return false;
        }
        if (signature.Length != 64) return false;
        using var key = ECDsa.Create();
        key.ImportFromPem(publicKeyPem);
        return key.VerifyData(Message(fileName, version, sha256Hex, sizeBytes), signature, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }
}
