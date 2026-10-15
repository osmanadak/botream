using System.IO;
using System.Globalization;
using System.Runtime.InteropServices;
using Botream.LicenseGenerator.Licensing;

namespace Botream.LicenseGenerator.Cli;

/// <summary>
/// Command-line use (automation, tests). Without arguments the window opens instead.
/// <code>
/// Botream-License-Generator.exe --init-key
/// Botream-License-Generator.exe --public-key [--out key.pem]
/// Botream-License-Generator.exe --create --server-key 7K3QD-M2XRA-9TV4N-HB8EW-C5GJP --customer "Acme" --expires 2027-12-31
///     --administrators 2 --bot-creators 5 --runners 10 [--notes "…"] [--out file.lic]
/// Botream-License-Generator.exe --verify file.lic
/// Botream-License-Generator.exe --export-backup --out backup.pem --password "…"
/// Botream-License-Generator.exe --import-backup backup.pem --password "…" [--replace]
/// Any of them: --key-dir &lt;folder&gt; uses another key folder than %LOCALAPPDATA%\Botream License Generator.
/// </code>
/// Exit codes: 0 success, 1 failure, 2 wrong arguments.
/// </summary>
public static class CommandLine
{
    private static readonly string[] Commands = ["--init-key", "--public-key", "--create", "--verify", "--export-backup", "--import-backup", "--help"];

    /// <summary>True when the arguments ask for a command-line action instead of the window.</summary>
    public static bool IsCommand(IReadOnlyList<string> args) => args.Any(arg => Commands.Contains(arg, StringComparer.OrdinalIgnoreCase));

    /// <summary>Runs the command and returns the exit code.</summary>
    public static int Run(IReadOnlyList<string> args, TextWriter output, TextWriter error)
    {
        Dictionary<string, string?> options;
        try
        {
            options = Parse(args);
        }
        catch (ArgumentException problem)
        {
            error.WriteLine(problem.Message);
            return 2;
        }
        var store = new SigningKeyStore(Get(options, "--key-dir"));
        try
        {
            if (options.ContainsKey("--help")) { output.WriteLine(Usage); return 0; }
            if (options.ContainsKey("--init-key")) return InitKey(store, output);
            if (options.ContainsKey("--public-key")) return PublicKey(store, options, output);
            if (options.ContainsKey("--create")) return Create(store, options, output);
            if (options.ContainsKey("--verify")) return Verify(store, options, output, error);
            if (options.ContainsKey("--export-backup")) return ExportBackup(store, options, output);
            if (options.ContainsKey("--import-backup")) return ImportBackup(store, options, output);
            error.WriteLine(Usage);
            return 2;
        }
        catch (ArgumentException problem)
        {
            error.WriteLine(problem.Message);
            return 2;
        }
        catch (Exception problem) when (problem is InvalidOperationException or IOException or UnauthorizedAccessException or FormatException)
        {
            error.WriteLine(problem.Message);
            return 1;
        }
    }

    /// <summary>Sends console output to the terminal that started this windowed program.</summary>
    public static void AttachToParentConsole()
    {
        const int attachParentProcess = -1;
        if (AttachConsole(attachParentProcess))
        {
            // Output already redirected (a pipe or a file) keeps going there.
            if (!Console.IsOutputRedirected) Console.SetOut(new StreamWriter(Console.OpenStandardOutput()) { AutoFlush = true });
            if (!Console.IsErrorRedirected) Console.SetError(new StreamWriter(Console.OpenStandardError()) { AutoFlush = true });
        }
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachConsole(int processId);

    private const string Usage = """
        Botream License Generator
          --init-key                       create the signing key of this Windows user
          --public-key [--out file.pem]    show (or save) the public key
          --create --server-key KEY --customer NAME --expires YYYY-MM-DD --administrators N --bot-creators N --runners N
                   [--notes TEXT] [--out file.lic]
                   KEY: the server key under Administration → Licenses; the license works on that server only
          --verify file.lic                check a license file against this key
          --export-backup --out file.pem --password PASSWORD
          --import-backup file.pem --password PASSWORD [--replace]
          --key-dir FOLDER                 key folder (default %LOCALAPPDATA%\Botream License Generator)
        """;

    private static int InitKey(SigningKeyStore store, TextWriter output)
    {
        if (store.HasKey)
        {
            output.WriteLine($"A signing key already exists in {store.Directory} (left unchanged).");
            output.WriteLine(store.PublicKeyPem());
            return 0;
        }
        store.CreateKey();
        output.WriteLine($"Signing key created in {store.Directory}. Export a password-protected backup and keep it safe.");
        output.WriteLine(store.PublicKeyPem());
        return 0;
    }

    private static int PublicKey(SigningKeyStore store, Dictionary<string, string?> options, TextWriter output)
    {
        var pem = store.PublicKeyPem();
        var path = Get(options, "--out");
        if (path is null) output.WriteLine(pem);
        else
        {
            File.WriteAllText(path, pem + Environment.NewLine);
            output.WriteLine($"Public key saved to {Path.GetFullPath(path)}");
        }
        return 0;
    }

    private static int Create(SigningKeyStore store, Dictionary<string, string?> options, TextWriter output)
    {
        var expires = Require(options, "--expires");
        if (!DateOnly.TryParseExact(expires, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var expiry)) throw new ArgumentException("--expires must be a date like 2027-12-31.");
        if (expiry < DateOnly.FromDateTime(DateTime.UtcNow)) throw new ArgumentException("--expires is in the past.");
        var license = LicenseData.Create(
            Require(options, "--server-key"),
            Require(options, "--customer"),
            expiry,
            Count(options, "--administrators"),
            Count(options, "--bot-creators"),
            Count(options, "--runners"),
            Get(options, "--notes"));
        using var key = store.LoadPrivateKey();
        var file = LicenseFile.Sign(license, key);
        var path = Get(options, "--out") ?? file.SuggestedFileName();
        file.Save(path);
        output.WriteLine($"License created: {Path.GetFullPath(path)}");
        output.WriteLine(Summary(license));
        return 0;
    }

    private static int Verify(SigningKeyStore store, Dictionary<string, string?> options, TextWriter output, TextWriter error)
    {
        var file = LicenseFile.Parse(File.ReadAllText(Require(options, "--verify")));
        using var key = store.LoadPrivateKey();
        if (!file.Verify(key))
        {
            error.WriteLine("The signature does NOT match this signing key (the file was changed or signed with another key).");
            return 1;
        }
        output.WriteLine("The signature is valid.");
        output.WriteLine(Summary(file.License));
        return 0;
    }

    private static int ExportBackup(SigningKeyStore store, Dictionary<string, string?> options, TextWriter output)
    {
        var path = Require(options, "--out");
        File.WriteAllText(path, store.ExportBackup(Require(options, "--password")) + Environment.NewLine);
        output.WriteLine($"Key backup saved to {Path.GetFullPath(path)}. Keep it and its password in separate safe places.");
        return 0;
    }

    private static int ImportBackup(SigningKeyStore store, Dictionary<string, string?> options, TextWriter output)
    {
        store.ImportBackup(File.ReadAllText(Require(options, "--import-backup")), Require(options, "--password"), options.ContainsKey("--replace"));
        output.WriteLine($"Signing key imported into {store.Directory}.");
        output.WriteLine(store.PublicKeyPem());
        return 0;
    }

    /// <summary>A few lines describing a license.</summary>
    public static string Summary(LicenseData license) => string.Join(Environment.NewLine,
        $"  License id:      {license.LicenseId}",
        $"  Server key:      {license.ServerKey}",
        $"  Customer:        {license.Customer}",
        $"  Issued:          {license.IssuedAt}",
        $"  Expires:         {license.ExpiresAt} (end of day, UTC)",
        $"  Administrators:  {license.Administrators}",
        $"  Bot Creators:    {license.BotCreators}",
        $"  Runners:         {license.Runners} (unattended robot agents)",
        $"  Notes:           {license.Notes ?? "-"}");

    private static Dictionary<string, string?> Parse(IReadOnlyList<string> args)
    {
        var options = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < args.Count; i++)
        {
            var name = args[i];
            if (!name.StartsWith("--", StringComparison.Ordinal)) throw new ArgumentException($"Unexpected argument '{name}'. Use --help.");
            string? value = null;
            if (i + 1 < args.Count && !args[i + 1].StartsWith("--", StringComparison.Ordinal)) value = args[++i];
            options[name] = value;
        }
        return options;
    }

    private static string? Get(Dictionary<string, string?> options, string name) => options.TryGetValue(name, out var value) ? value : null;

    private static string Require(Dictionary<string, string?> options, string name) =>
        Get(options, name) is { Length: > 0 } value ? value : throw new ArgumentException($"{name} is required.");

    private static int Count(Dictionary<string, string?> options, string name) =>
        int.TryParse(Require(options, name), NumberStyles.None, CultureInfo.InvariantCulture, out var value) ? value : throw new ArgumentException($"{name} must be a whole number.");
}
