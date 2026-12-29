using System.Security.Principal;
using Botream.Agent.Hosting;

namespace Botream.Agent.UI.Services;

/// <summary>
/// How this copy of the tray app runs.
/// <list type="bullet">
/// <item>Per user (development, or a copy run from anywhere): the user's own settings, the Run key
/// starts it at sign-in.</item>
/// <item>Machine (<c>--machine</c>, or started from the installation folder): the machine's
/// settings and identity; the BotreamAgent service starts it. Only administrators change settings.</item>
/// <item>Settings editor (<c>--machine --edit-settings</c>, started elevated from the settings
/// window): only shows the settings window, saves and exits; the running agent picks the change up.</item>
/// </list>
/// </summary>
public sealed record AgentUiMode(bool Machine, bool EditSettings, bool IsElevated)
{
    public const string MachineArgument = "--machine";
    public const string EditSettingsArgument = "--edit-settings";

    /// <summary>Machine settings are writable by administrators only.</summary>
    public bool CanEditSettings => !Machine || IsElevated;

    /// <param name="args">The app's command line.</param>
    /// <param name="hostArgs">The command line without the mode switches, for the generic host.</param>
    public static AgentUiMode FromArgs(string[] args, out string[] hostArgs)
    {
        var machine = args.Contains(MachineArgument, StringComparer.OrdinalIgnoreCase) || AgentInstallation.Contains(Environment.ProcessPath);
        var edit = args.Contains(EditSettingsArgument, StringComparer.OrdinalIgnoreCase);
        hostArgs = args.Where(arg => !arg.Equals(MachineArgument, StringComparison.OrdinalIgnoreCase) && !arg.Equals(EditSettingsArgument, StringComparison.OrdinalIgnoreCase)).ToArray();
        using var identity = WindowsIdentity.GetCurrent();
        var elevated = new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        return new AgentUiMode(machine, machine && edit, elevated);
    }
}
