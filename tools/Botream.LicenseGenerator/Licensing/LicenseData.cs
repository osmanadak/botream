using System.Globalization;
using System.Text.RegularExpressions;

namespace Botream.LicenseGenerator.Licensing;

/// <summary>
/// The signed part of a Botream license file. Mirrors <c>licenseDataSchema</c> in
/// packages/shared/src/schemas/license-schemas.ts; the server refuses anything else.
/// </summary>
/// <param name="LicenseId">Lowercase GUID, new for every file.</param>
/// <param name="Customer">Who the license is for (1–200 characters).</param>
/// <param name="IssuedAt">UTC time with whole seconds: 2026-10-12T09:30:00Z.</param>
/// <param name="ExpiresAt">Last valid day (YYYY-MM-DD); valid through the end of that day, UTC.</param>
/// <param name="Administrators">Active users with the Manage users and roles permission.</param>
/// <param name="BotCreators">Active users with the Edit tasks permission.</param>
/// <param name="Runners">Approved agents (machines).</param>
/// <param name="Notes">Optional free text (up to 2000 characters); left out when empty.</param>
public sealed record LicenseData(
    string LicenseId,
    string Customer,
    string IssuedAt,
    string ExpiresAt,
    int Administrators,
    int BotCreators,
    int Runners,
    string? Notes)
{
    /// <summary>Largest seat count a license may hold.</summary>
    public const int MaxSeats = 1_000_000;

    private static readonly Regex GuidPattern = new("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOptions.CultureInvariant);
    private static readonly Regex IssuedAtPattern = new(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$", RegexOptions.CultureInvariant);

    /// <summary>A new license issued now with a fresh id.</summary>
    public static LicenseData Create(string customer, DateOnly expiresAt, int administrators, int botCreators, int runners, string? notes, DateTime? issuedAtUtc = null)
    {
        var issued = issuedAtUtc ?? DateTime.UtcNow;
        var license = new LicenseData(
            Guid.NewGuid().ToString("D"),
            customer.Trim(),
            issued.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
            expiresAt.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            administrators,
            botCreators,
            runners,
            string.IsNullOrWhiteSpace(notes) ? null : notes.Trim());
        license.Validate();
        return license;
    }

    /// <summary>The expiry as a date.</summary>
    public DateOnly ExpiryDate => DateOnly.ParseExact(ExpiresAt, "yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Throws <see cref="ArgumentException"/> when a field is not what the server accepts.</summary>
    public void Validate()
    {
        if (!GuidPattern.IsMatch(LicenseId)) throw new ArgumentException("The license id must be a lowercase GUID.");
        if (string.IsNullOrWhiteSpace(Customer)) throw new ArgumentException("Enter the customer.");
        if (Customer.Length > 200) throw new ArgumentException("The customer name is longer than 200 characters.");
        if (!IssuedAtPattern.IsMatch(IssuedAt)) throw new ArgumentException("The issue time must look like 2026-10-12T09:30:00Z.");
        if (!DateOnly.TryParseExact(ExpiresAt, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) throw new ArgumentException("The expiry must be a date like 2027-12-31.");
        CheckSeats(Administrators, "administrators");
        CheckSeats(BotCreators, "bot creators");
        CheckSeats(Runners, "runners");
        if (Notes is { Length: > 2000 }) throw new ArgumentException("The notes are longer than 2000 characters.");
        LicenseCanonicalizer.EnsureWellFormed(Customer);
        if (Notes is not null) LicenseCanonicalizer.EnsureWellFormed(Notes);
    }

    private static void CheckSeats(int value, string name)
    {
        if (value is < 0 or > MaxSeats) throw new ArgumentException($"The number of {name} must be between 0 and {MaxSeats:N0}.");
    }
}
