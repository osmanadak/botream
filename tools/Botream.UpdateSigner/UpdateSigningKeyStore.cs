using System.Security.Cryptography;
using System.Text;

namespace Botream.UpdateSigner;

/// <summary>
/// The update signing key of this Windows user, like the License Generator's signing key: the
/// private key (PKCS#8) encrypted with DPAPI for the current user in <c>update-signing.dpapi</c>,
/// the public key as PEM next to it, both in <c>%LOCALAPPDATA%\Botream Build</c>. A
/// password-protected backup moves the key to another build machine.
/// </summary>
public sealed class UpdateSigningKeyStore(string? directory = null)
{
    private const string PrivateKeyFile = "update-signing.dpapi";
    private const string PublicKeyFile = "update-signing-public-key.pem";
    /// <summary>Iterations of PBKDF2 (SHA-256) for key backups.</summary>
    private const int BackupIterations = 600_000;
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Botream agent update signing key v1");

    /// <summary>%LOCALAPPDATA%\Botream Build.</summary>
    public static string DefaultDirectory =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream Build");

    public string Directory { get; } = directory ?? DefaultDirectory;

    private string PrivateKeyPath => Path.Combine(Directory, PrivateKeyFile);
    private string PublicKeyPath => Path.Combine(Directory, PublicKeyFile);

    public bool HasKey => File.Exists(PrivateKeyPath);

    /// <summary>Creates a new P-256 key pair. Refuses to replace an existing key.</summary>
    public void CreateKey()
    {
        if (HasKey) throw new InvalidOperationException($"An update signing key already exists in {Directory}.");
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        Save(key);
    }

    /// <summary>The private key (dispose it after use).</summary>
    public ECDsa LoadPrivateKey()
    {
        if (!HasKey) throw new InvalidOperationException($"There is no update signing key in {Directory}. Import the key backup (import-backup) on this build machine.");
        byte[] pkcs8;
        try
        {
            pkcs8 = ProtectedData.Unprotect(File.ReadAllBytes(PrivateKeyPath), Entropy, DataProtectionScope.CurrentUser);
        }
        catch (CryptographicException error)
        {
            throw new InvalidOperationException("The update signing key cannot be opened by this Windows user (it was protected for another user or computer). Import the key backup.", error);
        }
        try
        {
            var key = ECDsa.Create();
            key.ImportPkcs8PrivateKey(pkcs8, out _);
            return key;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pkcs8);
        }
    }

    /// <summary>The public key as PEM (SubjectPublicKeyInfo), embedded in the agent and the server.</summary>
    public string PublicKeyPem()
    {
        using var key = LoadPrivateKey();
        return key.ExportSubjectPublicKeyInfoPem();
    }

    /// <summary>The private key as a password-protected PEM (PBES2, AES-256-CBC, PBKDF2-SHA256).</summary>
    public string ExportBackup(string password)
    {
        if (password.Length < 12) throw new ArgumentException("Use a password of at least 12 characters for the key backup.");
        using var key = LoadPrivateKey();
        return key.ExportEncryptedPkcs8PrivateKeyPem(password, new PbeParameters(PbeEncryptionAlgorithm.Aes256Cbc, HashAlgorithmName.SHA256, BackupIterations));
    }

    /// <summary>Imports a backup made by <see cref="ExportBackup"/>, replacing a key only when <paramref name="replace"/> is set.</summary>
    public void ImportBackup(string pem, string password, bool replace)
    {
        if (HasKey && !replace) throw new InvalidOperationException($"An update signing key already exists in {Directory}.");
        using var key = ECDsa.Create();
        try
        {
            key.ImportFromEncryptedPem(pem, password);
        }
        catch (Exception error) when (error is CryptographicException or ArgumentException)
        {
            throw new InvalidOperationException("The backup could not be opened: wrong password or not a key backup.", error);
        }
        if (key.KeySize != 256) throw new InvalidOperationException("The backup does not hold a P-256 key.");
        Save(key);
    }

    private void Save(ECDsa key)
    {
        System.IO.Directory.CreateDirectory(Directory);
        var pkcs8 = key.ExportPkcs8PrivateKey();
        try
        {
            File.WriteAllBytes(PrivateKeyPath, ProtectedData.Protect(pkcs8, Entropy, DataProtectionScope.CurrentUser));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pkcs8);
        }
        File.WriteAllText(PublicKeyPath, key.ExportSubjectPublicKeyInfoPem() + Environment.NewLine, new UTF8Encoding(false));
    }
}
