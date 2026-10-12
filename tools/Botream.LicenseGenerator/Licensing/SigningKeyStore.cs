using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace Botream.LicenseGenerator.Licensing;

/// <summary>
/// The signing key of this Windows user: the private key (PKCS#8) encrypted with DPAPI for the
/// current user in <c>signing-key.dpapi</c>, and the public key as PEM in <c>public-key.pem</c>,
/// both in <c>%LOCALAPPDATA%\Botream License Generator</c>. Only this Windows user on this
/// computer can use the key; a password-protected backup (<see cref="ExportBackup"/>) moves it.
/// </summary>
public sealed class SigningKeyStore
{
    private const string PrivateKeyFile = "signing-key.dpapi";
    private const string PublicKeyFile = "public-key.pem";
    /// <summary>Iterations of PBKDF2 (SHA-256) for key backups.</summary>
    private const int BackupIterations = 600_000;
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Botream License Generator signing key v1");

    /// <summary>Uses <paramref name="directory"/>, or the default folder of this Windows user.</summary>
    public SigningKeyStore(string? directory = null)
    {
        Directory = directory ?? DefaultDirectory;
    }

    /// <summary>%LOCALAPPDATA%\Botream License Generator.</summary>
    public static string DefaultDirectory =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream License Generator");

    /// <summary>Where the key files are.</summary>
    public string Directory { get; }

    private string PrivateKeyPath => Path.Combine(Directory, PrivateKeyFile);
    private string PublicKeyPath => Path.Combine(Directory, PublicKeyFile);

    /// <summary>True when this user has a signing key.</summary>
    public bool HasKey => File.Exists(PrivateKeyPath);

    /// <summary>Creates a new P-256 key pair. Refuses to replace an existing key.</summary>
    public void CreateKey()
    {
        if (HasKey) throw new InvalidOperationException($"A signing key already exists in {Directory}.");
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        Save(key);
    }

    /// <summary>The private key (dispose it after use).</summary>
    public ECDsa LoadPrivateKey()
    {
        if (!HasKey) throw new InvalidOperationException("There is no signing key on this computer. Create one or import a key backup.");
        byte[] pkcs8;
        try
        {
            pkcs8 = ProtectedData.Unprotect(File.ReadAllBytes(PrivateKeyPath), Entropy, DataProtectionScope.CurrentUser);
        }
        catch (CryptographicException error)
        {
            throw new InvalidOperationException("The signing key cannot be opened by this Windows user (it was protected for another user or computer). Import a key backup.", error);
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

    /// <summary>The public key as PEM (SubjectPublicKeyInfo), to embed in the server.</summary>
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

    /// <summary>Imports a backup made by <see cref="ExportBackup"/>, replacing the key only when <paramref name="replace"/> is set.</summary>
    public void ImportBackup(string pem, string password, bool replace)
    {
        if (HasKey && !replace) throw new InvalidOperationException($"A signing key already exists in {Directory}.");
        using var key = ECDsa.Create();
        try
        {
            key.ImportFromEncryptedPem(pem, password);
        }
        catch (CryptographicException error)
        {
            throw new InvalidOperationException("The backup could not be opened: wrong password or not a Botream key backup.", error);
        }
        catch (ArgumentException error)
        {
            throw new InvalidOperationException("This file is not a key backup (an encrypted private key PEM).", error);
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
