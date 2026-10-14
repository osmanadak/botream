using System.Globalization;
using System.Text;

namespace Botream.LicenseGenerator.Licensing;

/// <summary>
/// Builds the exact text that is signed. Must stay identical to <c>canonicalLicenseJson</c> in
/// packages/shared/src/schemas/license-schemas.ts (tests/shared-tests/fixtures/license-vector.json
/// is checked by both test suites):
/// <list type="bullet">
/// <item>a JSON object with the members licenseId, serverKey, customer, issuedAt, expiresAt, administrators,
/// botCreators, runners, notes — in this order; notes only when present and not empty;</item>
/// <item>no whitespace between tokens;</item>
/// <item>strings: <c>"</c> and <c>\</c> escaped with a backslash, U+0008/0009/000A/000C/000D as
/// \b \t \n \f \r, other characters below U+0020 as \u00xx (lowercase hex), everything else as is;</item>
/// <item>counts as plain decimal integers.</item>
/// </list>
/// The signature covers the UTF-8 bytes of that text.
/// </summary>
public static class LicenseCanonicalizer
{
    /// <summary>The canonical JSON text of a license.</summary>
    public static string Canonicalize(LicenseData license)
    {
        var builder = new StringBuilder(256);
        builder.Append('{');
        AppendString(builder, "licenseId", license.LicenseId, first: true);
        AppendString(builder, "serverKey", license.ServerKey);
        AppendString(builder, "customer", license.Customer);
        AppendString(builder, "issuedAt", license.IssuedAt);
        AppendString(builder, "expiresAt", license.ExpiresAt);
        AppendNumber(builder, "administrators", license.Administrators);
        AppendNumber(builder, "botCreators", license.BotCreators);
        AppendNumber(builder, "runners", license.Runners);
        if (!string.IsNullOrEmpty(license.Notes)) AppendString(builder, "notes", license.Notes);
        builder.Append('}');
        return builder.ToString();
    }

    /// <summary>The bytes that are signed.</summary>
    public static byte[] CanonicalBytes(LicenseData license) => new UTF8Encoding(false).GetBytes(Canonicalize(license));

    /// <summary>A JSON string literal escaped the canonical way.</summary>
    public static string JsonString(string value)
    {
        var builder = new StringBuilder(value.Length + 2);
        WriteString(builder, value);
        return builder.ToString();
    }

    /// <summary>Throws when the text has a lone surrogate (it has no UTF-8 encoding).</summary>
    public static void EnsureWellFormed(string value)
    {
        for (var i = 0; i < value.Length; i++)
        {
            var c = value[i];
            if (char.IsHighSurrogate(c) && i + 1 < value.Length && char.IsLowSurrogate(value[i + 1])) { i++; continue; }
            if (char.IsSurrogate(c)) throw new ArgumentException("The text contains an invalid character.");
        }
    }

    private static void AppendString(StringBuilder builder, string key, string value, bool first = false)
    {
        if (!first) builder.Append(',');
        WriteString(builder, key);
        builder.Append(':');
        WriteString(builder, value);
    }

    private static void AppendNumber(StringBuilder builder, string key, int value)
    {
        builder.Append(',');
        WriteString(builder, key);
        builder.Append(':');
        builder.Append(value.ToString(CultureInfo.InvariantCulture));
    }

    private static void WriteString(StringBuilder builder, string value)
    {
        EnsureWellFormed(value);
        builder.Append('"');
        foreach (var c in value)
        {
            switch (c)
            {
                case '"': builder.Append("\\\""); break;
                case '\\': builder.Append("\\\\"); break;
                case '\b': builder.Append("\\b"); break;
                case '\t': builder.Append("\\t"); break;
                case '\n': builder.Append("\\n"); break;
                case '\f': builder.Append("\\f"); break;
                case '\r': builder.Append("\\r"); break;
                default:
                    if (c < 0x20) builder.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else builder.Append(c);
                    break;
            }
        }
        builder.Append('"');
    }
}
