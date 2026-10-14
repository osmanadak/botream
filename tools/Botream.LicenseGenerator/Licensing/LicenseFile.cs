using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace Botream.LicenseGenerator.Licensing;

/// <summary>
/// A signed license file (<c>.lic</c>, UTF-8 JSON):
/// <c>{ "format": 2, "license": { … }, "signature": "&lt;base64&gt;" }</c>. The signature is
/// ECDSA P-256 / SHA-256 in IEEE P1363 form (r‖s, 64 bytes) over
/// <see cref="LicenseCanonicalizer.CanonicalBytes"/>.
/// </summary>
public sealed record LicenseFile(LicenseData License, string Signature)
{
    /// <summary>The file format this tool writes and the server reads.</summary>
    public const int Format = 2;

    /// <summary>Signs a license with the private key.</summary>
    public static LicenseFile Sign(LicenseData license, ECDsa privateKey)
    {
        license.Validate();
        var signature = privateKey.SignData(LicenseCanonicalizer.CanonicalBytes(license), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return new LicenseFile(license, Convert.ToBase64String(signature));
    }

    /// <summary>True when the signature matches the license and the public key.</summary>
    public bool Verify(ECDsa publicKey)
    {
        byte[] signature;
        try { signature = Convert.FromBase64String(Signature); }
        catch (FormatException) { return false; }
        return publicKey.VerifyData(LicenseCanonicalizer.CanonicalBytes(License), signature, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }

    /// <summary>The file's text (indented JSON, non-ASCII characters kept readable).</summary>
    public string ToJson()
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions { Indented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            writer.WriteStartObject();
            writer.WriteNumber("format", Format);
            writer.WriteStartObject("license");
            writer.WriteString("licenseId", License.LicenseId);
            writer.WriteString("serverKey", License.ServerKey);
            writer.WriteString("customer", License.Customer);
            writer.WriteString("issuedAt", License.IssuedAt);
            writer.WriteString("expiresAt", License.ExpiresAt);
            writer.WriteNumber("administrators", License.Administrators);
            writer.WriteNumber("botCreators", License.BotCreators);
            writer.WriteNumber("runners", License.Runners);
            if (!string.IsNullOrEmpty(License.Notes)) writer.WriteString("notes", License.Notes);
            writer.WriteEndObject();
            writer.WriteString("signature", Signature);
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray()) + Environment.NewLine;
    }

    /// <summary>Writes the file as UTF-8 without a byte order mark.</summary>
    public void Save(string path) => File.WriteAllText(path, ToJson(), new UTF8Encoding(false));

    /// <summary>Reads a license file; throws <see cref="FormatException"/> when it is not one.</summary>
    public static LicenseFile Parse(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json.TrimStart('\uFEFF'));
            var root = document.RootElement;
            if (root.GetProperty("format").GetInt32() != Format) throw new FormatException($"Unsupported license format (expected {Format}).");
            var license = root.GetProperty("license");
            var data = new LicenseData(
                license.GetProperty("licenseId").GetString() ?? "",
                license.GetProperty("serverKey").GetString() ?? "",
                license.GetProperty("customer").GetString() ?? "",
                license.GetProperty("issuedAt").GetString() ?? "",
                license.GetProperty("expiresAt").GetString() ?? "",
                license.GetProperty("administrators").GetInt32(),
                license.GetProperty("botCreators").GetInt32(),
                license.GetProperty("runners").GetInt32(),
                license.TryGetProperty("notes", out var notes) ? notes.GetString() : null);
            data.Validate();
            return new LicenseFile(data, root.GetProperty("signature").GetString() ?? "");
        }
        catch (Exception error) when (error is JsonException or KeyNotFoundException or InvalidOperationException or ArgumentException)
        {
            throw new FormatException($"This is not a Botream license file: {error.Message}", error);
        }
    }

    /// <summary>
    /// The suggested file name: &lt;customer&gt;-&lt;first group of the server key&gt;-&lt;expiry&gt;.lic with
    /// unsafe characters replaced (a customer's servers get files that are told apart).
    /// </summary>
    public string SuggestedFileName()
    {
        var invalid = Path.GetInvalidFileNameChars();
        var customer = new string(License.Customer.Select(c => invalid.Contains(c) || char.IsWhiteSpace(c) ? '-' : c).ToArray()).Trim('-', '.');
        if (customer.Length > 60) customer = customer[..60];
        if (customer.Length == 0) customer = "license";
        return $"{customer}-{License.ServerKey[..5]}-{License.ExpiresAt}.lic";
    }
}
