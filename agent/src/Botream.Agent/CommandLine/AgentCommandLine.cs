using System.ComponentModel;
using System.Security.Principal;
using Botream.Agent.Hosting;
using Botream.Agent.Sessions;

namespace Botream.Agent.CommandLine;

/// <summary>
/// Administration commands of Botream.Agent.exe, used by the installer and for scripted setups.
/// Secrets are never taken as plain arguments (they would show in process lists): they come from
/// standard input, an environment variable or a masked prompt.
/// </summary>
public static class AgentCommandLine
{
    public const int Ok = 0;
    public const int Failed = 1;
    public const int Usage = 2;
    public const int NotAdministrator = 5;

    private const string Help = """
        Botream.Agent.exe configure [--server <url>] [--name <agent name>] [--unattended true|false]
                                  [--token-stdin | --token-env <variable>] [--http-updates true|false]
            Writes this machine's agent settings (%ProgramData%\Botream\agent.json). The running
            agent picks them up by itself. --http-updates false: no automatic updates while the
            server address is http:// (use https).

        Botream.Agent.exe autologon enable --user <DOMAIN\user | user> [--password-stdin | --password-env <variable>]
        Botream.Agent.exe autologon disable
        Botream.Agent.exe autologon status
            Automatic Windows sign-in for unattended robot machines. The password is kept as an
            LSA secret, never in the registry.

        Without --...-stdin or --...-env, secrets are asked for with a hidden prompt.
        All commands need an elevated (administrator) prompt.
        """;

    public static bool Handles(string[] args) => args is ["configure", ..] or ["autologon", ..] or ["help" or "--help" or "-h" or "/?", ..];

    public static int Run(string[] args)
    {
        if (args[0] is "help" or "--help" or "-h" or "/?")
        {
            Console.WriteLine(Help);
            return Ok;
        }
        if (!IsAdministrator())
        {
            Console.Error.WriteLine("Run this from an elevated (administrator) prompt.");
            return NotAdministrator;
        }
        try
        {
            var options = Options.Parse(args.Skip(1));
            return args switch
            {
                ["configure", ..] => Configure(options),
                ["autologon", "enable", ..] => EnableAutoLogon(Options.Parse(args.Skip(2))),
                ["autologon", "disable", ..] => DisableAutoLogon(),
                ["autologon", "status", ..] => ShowAutoLogon(),
                _ => UsageError("Unknown command."),
            };
        }
        catch (ArgumentException exception)
        {
            return UsageError(exception.Message);
        }
        catch (Exception exception) when (exception is Win32Exception or IOException or UnauthorizedAccessException)
        {
            Console.Error.WriteLine(exception.Message);
            return Failed;
        }
    }

    private static int Configure(Options options)
    {
        // The folder's access rules first: settings a standard user planted are put aside, not edited.
        foreach (var note in MachineDataFolder.Secure()) Console.WriteLine($"Note: {note}");
        var store = AgentSettingsStore.ForMachine();
        var settings = store.Load();
        if (options.Value("server") is { } server)
        {
            if (!Uri.TryCreate(server, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                throw new ArgumentException("--server must be an http(s) address, e.g. http://rpa-server:3000");
            }
            settings.ServerUrl = server.TrimEnd('/');
        }
        if (options.Value("name") is { } name)
        {
            if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100) throw new ArgumentException("--name must be 1 to 100 characters");
            settings.AgentName = name.Trim();
        }
        if (options.Value("unattended") is { } unattended)
        {
            settings.Unattended = bool.TryParse(unattended, out var value) ? value : throw new ArgumentException("--unattended must be true or false");
        }
        if (options.Value("http-updates") is { } httpUpdates)
        {
            settings.AllowHttpUpdates = bool.TryParse(httpUpdates, out var value) ? value : throw new ArgumentException("--http-updates must be true or false");
        }
        if (ReadSecret(options, "token", "Registration token: ", required: false) is { } token) settings.RegistrationToken = token;

        store.Save(settings);
        Console.WriteLine($"Saved {store.FilePath}");
        Console.WriteLine($"  Server:     {settings.ServerUrl}");
        Console.WriteLine($"  Agent name: {settings.AgentName}");
        Console.WriteLine($"  Token:      {(settings.RegistrationToken.Length > 0 ? "set" : "missing")}");
        Console.WriteLine($"  Mode:       {(settings.Unattended ? "unattended robot machine" : "workstation")}");
        Console.WriteLine($"  Updates:    {(settings.AllowHttpUpdates ? "also over http" : "https only")}");
        if (settings.Unattended && !AutoLogon.Status().Enabled)
        {
            Console.WriteLine("Note: automatic sign-in is off; run `Botream.Agent.exe autologon enable --user <account>`.");
        }
        return Ok;
    }

    private static int EnableAutoLogon(Options options)
    {
        var account = options.Value("user") ?? throw new ArgumentException("--user is required");
        var (user, domain) = AutoLogon.ParseAccount(account);
        var password = ReadSecret(options, "password", $"Password for {account}: ", required: true)!;
        AutoLogon.Enable(user, domain, password);
        Console.WriteLine($"Automatic sign-in is on for {(domain.Length == 0 ? user : $"{domain}\\{user}")}. It takes effect at the next restart.");
        return Ok;
    }

    private static int DisableAutoLogon()
    {
        AutoLogon.Disable();
        Console.WriteLine("Automatic sign-in is off and the stored password was removed.");
        return Ok;
    }

    private static int ShowAutoLogon()
    {
        var status = AutoLogon.Status();
        Console.WriteLine($"Automatic sign-in: {(status.Enabled ? "on" : "off")}");
        Console.WriteLine($"Account:           {status.User ?? "-"}");
        Console.WriteLine($"Password stored:   {(status.PasswordStored ? "yes (LSA secret)" : "no")}");
        return Ok;
    }

    /// <summary>--{name}-stdin, --{name}-env VARIABLE, or a hidden prompt when a person is at the console.</summary>
    private static string? ReadSecret(Options options, string name, string prompt, bool required)
    {
        string? secret = null;
        if (options.Flag($"{name}-stdin"))
        {
            secret = Console.In.ReadLine();
        }
        else if (options.Value($"{name}-env") is { } variable)
        {
            secret = Environment.GetEnvironmentVariable(variable) ?? throw new ArgumentException($"Environment variable {variable} is not set");
        }
        else if (required && !Console.IsInputRedirected)
        {
            secret = PromptHidden(prompt);
        }
        if (required && string.IsNullOrEmpty(secret)) throw new ArgumentException($"The {name} is required");
        return string.IsNullOrEmpty(secret) ? null : secret.Trim('\r', '\n');
    }

    private static string PromptHidden(string prompt)
    {
        Console.Write(prompt);
        var text = new System.Text.StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter) break;
            if (key.Key == ConsoleKey.Backspace)
            {
                if (text.Length > 0) text.Length--;
            }
            else if (!char.IsControl(key.KeyChar))
            {
                text.Append(key.KeyChar);
            }
        }
        Console.WriteLine();
        return text.ToString();
    }

    private static int UsageError(string message)
    {
        Console.Error.WriteLine(message);
        Console.Error.WriteLine();
        Console.Error.WriteLine(Help);
        return Usage;
    }

    private static bool IsAdministrator()
    {
        using var identity = WindowsIdentity.GetCurrent();
        return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }

    /// <summary>--name value pairs and bare --flags.</summary>
    private sealed class Options
    {
        private readonly Dictionary<string, string?> _values = new(StringComparer.OrdinalIgnoreCase);

        public static Options Parse(IEnumerable<string> args)
        {
            var options = new Options();
            var list = args.ToList();
            for (var i = 0; i < list.Count; i++)
            {
                if (!list[i].StartsWith("--", StringComparison.Ordinal)) continue;
                var name = list[i][2..];
                var hasValue = i + 1 < list.Count && !list[i + 1].StartsWith("--", StringComparison.Ordinal);
                options._values[name] = hasValue ? list[++i] : null;
            }
            return options;
        }

        public string? Value(string name) => _values.TryGetValue(name, out var value) ? value : null;

        public bool Flag(string name) => _values.ContainsKey(name);
    }
}
