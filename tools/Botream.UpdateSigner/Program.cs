using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Botream.UpdateSigner;
using Botream.Agent.Updates;

// Botream Update Signer: signs agent installers on the build machine (installer\build-agent.ps1 runs
// `sign`). The private key stays with this Windows user (%LOCALAPPDATA%\Botream Build, DPAPI).
//
//   sign <Botream-Agent-x.y.z.msi> --public-key <pem>   writes <msi>.sig (the key must match <pem>)
//   create-key                                          makes the key once and prints its public key
//   public-key                                          prints the public key
//   export-backup <file>                                password-protected copy (password asked)
//   import-backup <file> [--replace]                    the key on another build machine
var store = new UpdateSigningKeyStore(Environment.GetEnvironmentVariable("BOTREAM_UPDATE_KEY_DIR"));
try
{
    switch (args.FirstOrDefault())
    {
        case "sign":
            return Sign(store, args.Skip(1).ToArray());
        case "create-key":
            store.CreateKey();
            Console.WriteLine($"Created the update signing key in {store.Directory}. Make a backup now (export-backup) and keep it safe:");
            Console.WriteLine("without it no update for installed agents can be signed again.");
            Console.Write(store.PublicKeyPem());
            Console.WriteLine();
            return 0;
        case "public-key":
            Console.Write(store.PublicKeyPem());
            Console.WriteLine();
            return 0;
        case "export-backup" when args.Length == 2:
            File.WriteAllText(args[1], store.ExportBackup(ReadPassword("Backup password (at least 12 characters): ")), new UTF8Encoding(false));
            Console.WriteLine($"Wrote {args[1]}");
            return 0;
        case "import-backup" when args.Length >= 2:
            store.ImportBackup(File.ReadAllText(args[1]), ReadPassword("Backup password: "), args.Contains("--replace"));
            Console.WriteLine($"Imported the update signing key into {store.Directory}");
            return 0;
        default:
            Console.Error.WriteLine("Usage: Botream.UpdateSigner sign <msi> --public-key <pem> | create-key | public-key | export-backup <file> | import-backup <file> [--replace]");
            return 2;
    }
}
catch (Exception error) when (error is InvalidOperationException or ArgumentException or IOException or CryptographicException or UnauthorizedAccessException)
{
    Console.Error.WriteLine(error.Message);
    return 1;
}

static int Sign(UpdateSigningKeyStore store, string[] args)
{
    var msi = args.FirstOrDefault(arg => !arg.StartsWith("--", StringComparison.Ordinal));
    var publicKeyIndex = Array.IndexOf(args, "--public-key");
    if (msi is null || publicKeyIndex < 0 || publicKeyIndex + 1 >= args.Length) throw new ArgumentException("Usage: sign <Botream-Agent-x.y.z.msi> --public-key <pem>");
    var fileName = Path.GetFileName(msi);
    var match = Regex.Match(fileName, @"^Botream-Agent-(\d+\.\d+\.\d+)\.msi$", RegexOptions.IgnoreCase);
    if (!match.Success) throw new ArgumentException($"{fileName} is not named Botream-Agent-<major>.<minor>.<patch>.msi");

    // The key agents trust (in the repository) must be this machine's key, or agents refuse the package.
    var trusted = File.ReadAllText(args[publicKeyIndex + 1]).Trim();
    using var key = store.LoadPrivateKey();
    if (!string.Equals(Normalize(key.ExportSubjectPublicKeyInfoPem()), Normalize(trusted), StringComparison.Ordinal))
    {
        throw new InvalidOperationException($"The update signing key in {store.Directory} is not the one agents trust ({args[publicKeyIndex + 1]}). Import the right key backup.");
    }

    byte[] hash;
    long size;
    using (var file = File.OpenRead(msi))
    {
        hash = SHA256.HashData(file);
        size = file.Length;
    }
    var sha256 = Convert.ToHexString(hash).ToLowerInvariant();
    var signature = UpdatePackageSignature.Sign(key, fileName, match.Groups[1].Value, sha256, size);
    if (!UpdatePackageSignature.Verify(signature, fileName, match.Groups[1].Value, sha256, size, trusted)) throw new InvalidOperationException("The new signature does not verify");
    File.WriteAllText(msi + ".sig", signature + "\n", new UTF8Encoding(false));
    Console.WriteLine($"Signed {fileName} ({msi}.sig)");
    return 0;
}

static string Normalize(string pem) => Regex.Replace(pem, @"\s+", string.Empty);

static string ReadPassword(string prompt)
{
    if (Environment.GetEnvironmentVariable("BOTREAM_UPDATE_KEY_PASSWORD") is { Length: > 0 } fromEnvironment) return fromEnvironment;
    Console.Write(prompt);
    var password = new StringBuilder();
    while (true)
    {
        var key = Console.ReadKey(intercept: true);
        if (key.Key == ConsoleKey.Enter) break;
        if (key.Key == ConsoleKey.Backspace && password.Length > 0) password.Length--;
        else if (!char.IsControl(key.KeyChar)) password.Append(key.KeyChar);
    }
    Console.WriteLine();
    return password.ToString();
}
