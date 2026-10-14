using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Botream.LicenseGenerator.Cli;
using Botream.LicenseGenerator.Licensing;

namespace Botream.LicenseGenerator.Tests;

public sealed class LicenseSigningTests : IDisposable
{
    private const string Key = "7K3QD-M2XRA-9TV4N-HB8EW-C5GJP";

    private readonly string _keyDir = Path.Combine(Path.GetTempPath(), "botream-license-tests-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_keyDir)) Directory.Delete(_keyDir, recursive: true);
    }

    private static JsonElement Vector()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "license-vector.json");
        return JsonDocument.Parse(File.ReadAllText(path)).RootElement;
    }

    private static LicenseData FromJson(JsonElement license) => new(
        license.GetProperty("licenseId").GetString()!,
        license.GetProperty("serverKey").GetString()!,
        license.GetProperty("customer").GetString()!,
        license.GetProperty("issuedAt").GetString()!,
        license.GetProperty("expiresAt").GetString()!,
        license.GetProperty("administrators").GetInt32(),
        license.GetProperty("botCreators").GetInt32(),
        license.GetProperty("runners").GetInt32(),
        license.TryGetProperty("notes", out var notes) ? notes.GetString() : null);

    [Fact]
    public void Canonical_form_matches_the_shared_vector()
    {
        var vector = Vector();
        foreach (var testCase in vector.GetProperty("canonicalCases").EnumerateArray())
        {
            Assert.Equal(testCase.GetProperty("canonical").GetString(), LicenseCanonicalizer.Canonicalize(FromJson(testCase.GetProperty("license"))));
        }
        var signed = vector.GetProperty("signed");
        Assert.Equal(signed.GetProperty("canonical").GetString(), LicenseCanonicalizer.Canonicalize(FromJson(signed.GetProperty("file").GetProperty("license"))));
    }

    [Fact]
    public void The_vector_signature_verifies_and_a_changed_license_does_not()
    {
        var vector = Vector();
        using var publicKey = ECDsa.Create();
        publicKey.ImportFromPem(vector.GetProperty("publicKeyPem").GetString()!);
        var file = LicenseFile.Parse(vector.GetProperty("signed").GetProperty("file").GetRawText());
        Assert.True(file.Verify(publicKey));
        Assert.False((file with { License = file.License with { Runners = file.License.Runners + 1 } }).Verify(publicKey));
        Assert.False((file with { License = file.License with { ExpiresAt = "2100-12-31" } }).Verify(publicKey));
        Assert.False((file with { Signature = "not base64!" }).Verify(publicKey));
    }

    [Fact]
    public void Signed_files_round_trip_through_their_text()
    {
        var store = new SigningKeyStore(_keyDir);
        store.CreateKey();
        var license = LicenseData.Create(" 7k3qd m2xra 9tv4n hb8ew c5gjp ", "  Acme \"Corp\"  ", new DateOnly(2030, 1, 31), 1, 2, 3, "  ");
        Assert.Equal("Acme \"Corp\"", license.Customer);
        Assert.Null(license.Notes);
        using var key = store.LoadPrivateKey();
        var file = LicenseFile.Sign(license, key);
        var parsed = LicenseFile.Parse(file.ToJson());
        Assert.Equal(license, parsed.License);
        Assert.True(parsed.Verify(key));
        Assert.Equal("Acme--Corp-7K3QD-2030-01-31.lic", file.SuggestedFileName());
        Assert.Equal("7K3QD-M2XRA-9TV4N-HB8EW-C5GJP", license.ServerKey);
    }

    [Fact]
    public void The_key_is_protected_and_moves_only_with_its_backup_password()
    {
        var store = new SigningKeyStore(_keyDir);
        Assert.False(store.HasKey);
        store.CreateKey();
        Assert.Throws<InvalidOperationException>(() => store.CreateKey());
        var stored = File.ReadAllBytes(Path.Combine(_keyDir, "signing-key.dpapi"));
        Assert.ThrowsAny<CryptographicException>(() => { using var probe = ECDsa.Create(); probe.ImportPkcs8PrivateKey(stored, out _); });

        var publicPem = store.PublicKeyPem();
        Assert.Contains("BEGIN PUBLIC KEY", publicPem);
        Assert.Throws<ArgumentException>(() => store.ExportBackup("short"));
        var backup = store.ExportBackup("correct horse battery");
        Assert.Contains("BEGIN ENCRYPTED PRIVATE KEY", backup);

        var other = new SigningKeyStore(Path.Combine(_keyDir, "other"));
        Assert.Throws<InvalidOperationException>(() => other.ImportBackup(backup, "wrong password!!", replace: false));
        other.ImportBackup(backup, "correct horse battery", replace: false);
        Assert.Equal(publicPem, other.PublicKeyPem());
        Assert.Throws<InvalidOperationException>(() => other.ImportBackup(backup, "correct horse battery", replace: false));
    }

    [Fact]
    public void Invalid_licenses_are_refused()
    {
        Assert.Throws<ArgumentException>(() => LicenseData.Create(Key, " ", new DateOnly(2030, 1, 1), 1, 1, 1, null));
        Assert.Throws<ArgumentException>(() => LicenseData.Create(Key, "Acme", new DateOnly(2030, 1, 1), -1, 1, 1, null));
        Assert.Throws<ArgumentException>(() => LicenseData.Create(Key, "Acme\uD800", new DateOnly(2030, 1, 1), 1, 1, 1, null));
        // Not a server key: too short, or a letter Crockford base32 does not use.
        Assert.Throws<ArgumentException>(() => LicenseData.Create("7K3QD-M2XRA-9TV4N-HB8EW", "Acme", new DateOnly(2030, 1, 1), 1, 1, 1, null));
        Assert.Throws<ArgumentException>(() => LicenseData.Create("7K3QD-M2XRA-9TV4N-HB8EW-C5GJU", "Acme", new DateOnly(2030, 1, 1), 1, 1, 1, null));
        Assert.Throws<FormatException>(() => LicenseFile.Parse("{\"format\":1}"));
        Assert.Throws<FormatException>(() => LicenseFile.Parse("not json"));
    }

    [Fact]
    public void The_command_line_creates_and_verifies_a_license()
    {
        var output = new StringWriter();
        var error = new StringWriter();
        Assert.Equal(0, CommandLine.Run(["--init-key", "--key-dir", _keyDir], output, error));
        var path = Path.Combine(_keyDir, "acme.lic");
        var code = CommandLine.Run(
            ["--create", "--key-dir", _keyDir, "--server-key", Key, "--customer", "Acme", "--expires", "2099-12-31", "--administrators", "1", "--bot-creators", "2", "--runners", "3", "--out", path],
            output, error);
        Assert.True(code == 0, error.ToString());
        Assert.Equal(0, CommandLine.Run(["--verify", path, "--key-dir", _keyDir], output, error));
        Assert.Equal(2, CommandLine.Run(["--create", "--key-dir", _keyDir, "--customer", "Acme"], output, error));
        // Without a server key no license is made.
        Assert.Equal(2, CommandLine.Run(["--create", "--key-dir", _keyDir, "--customer", "Acme", "--expires", "2099-12-31", "--administrators", "1", "--bot-creators", "1", "--runners", "1"], output, error));
        Assert.Contains("Server key:      7K3QD-M2XRA-9TV4N-HB8EW-C5GJP", output.ToString());
        Assert.Equal(2, CommandLine.Run(["--create", "--key-dir", _keyDir, "--server-key", Key, "--customer", "Acme", "--expires", "2000-01-01", "--administrators", "1", "--bot-creators", "1", "--runners", "1"], output, error));
    }
}
