using System.ComponentModel;
using System.Diagnostics;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Task1.Agent.Hosting;
using Task1.Agent.UI.Services;

namespace Task1.Agent.UI.ViewModels;

/// <summary>
/// Server URL, agent name, registration token and auto-start. Saving reconnects. An installed
/// agent's settings belong to the machine: standard users see them and can ask for elevation.
/// </summary>
public sealed partial class SettingsViewModel : ObservableObject
{
    private readonly AgentConnection _connection;
    private readonly AgentSettingsStore _store;
    private readonly AgentUiMode _mode;

    public SettingsViewModel(AgentConnection connection, AgentSettingsStore store, AgentUiMode mode)
    {
        _connection = connection;
        _store = store;
        _mode = mode;
        // The editor process never connects, so it reads the file itself.
        var settings = mode.EditSettings ? store.Load() : connection.Settings;
        _serverUrl = settings.ServerUrl;
        _agentName = settings.AgentName;
        _startWithWindows = settings.StartWithWindows;
        HasStoredToken = settings.RegistrationToken.Length > 0;
        Unattended = settings.Unattended;
    }

    /// <summary>Raised after a successful save, or once the elevated editor took over, so the window can close.</summary>
    public event Action? CloseRequested;

    /// <summary>The token is never shown again; an empty box keeps the stored one.</summary>
    public bool HasStoredToken { get; }

    public string TokenPlaceholder => HasStoredToken ? "Saved (leave empty to keep it)" : "Paste the server's AGENT_REGISTRATION_TOKEN";

    public string TokenHint => _mode.Machine
        ? "Ask your administrator. It is stored encrypted on this machine."
        : "Ask your administrator. It is stored encrypted for your Windows account.";

    public bool CanEdit => _mode.CanEditSettings;

    /// <summary>Installed agents are started by the BotreamAgent service, not by the Run key.</summary>
    public bool ShowStartWithWindows => !_mode.Machine;

    public bool ShowMachineNote => _mode.Machine;

    public bool ShowChangeAsAdministrator => !_mode.CanEditSettings;

    public bool Unattended { get; }

    public string MachineNote => Unattended
        ? "These settings apply to every user of this machine. It is set up as an unattended robot: Windows signs in automatically and the agent is always kept running."
        : "These settings apply to every user of this machine. The Botream Agent service starts the agent when someone signs in.";

    [ObservableProperty]
    private string _serverUrl;

    [ObservableProperty]
    private string _agentName;

    [ObservableProperty]
    private bool _startWithWindows;

    [ObservableProperty]
    private string? _error;

    /// <summary>Set by the view from its PasswordBox (passwords are not bindable on purpose).</summary>
    public string NewToken { get; set; } = string.Empty;

    [RelayCommand]
    private async Task Save()
    {
        var url = ServerUrl.Trim();
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            Error = "Enter the server address, e.g. http://rpa-server:3000";
            return;
        }
        if (string.IsNullOrWhiteSpace(AgentName) || AgentName.Trim().Length > 100)
        {
            Error = "Enter an agent name (at most 100 characters)";
            return;
        }
        if (!HasStoredToken && string.IsNullOrWhiteSpace(NewToken))
        {
            Error = "Enter the registration token";
            return;
        }

        var settings = (_mode.EditSettings ? _store.Load() : _connection.Settings).Clone();
        settings.ServerUrl = url.TrimEnd('/');
        settings.AgentName = AgentName.Trim();
        if (!_mode.Machine) settings.StartWithWindows = StartWithWindows;
        if (!string.IsNullOrWhiteSpace(NewToken)) settings.RegistrationToken = NewToken.Trim();

        Error = null;
        try
        {
            if (_mode.EditSettings)
            {
                // The running agent notices the file change and reconnects.
                _store.Save(settings);
            }
            else
            {
                if (!_mode.Machine) AutoStart.Apply(settings.StartWithWindows);
                await _connection.ApplySettingsAsync(settings);
            }
        }
        catch (UnauthorizedAccessException)
        {
            Error = "Only an administrator can change this machine's settings.";
            return;
        }
        CloseRequested?.Invoke();
    }

    /// <summary>Opens the settings again in an elevated copy of the app (UAC prompt).</summary>
    [RelayCommand]
    private void ChangeAsAdministrator()
    {
        try
        {
            Process.Start(new ProcessStartInfo(Environment.ProcessPath!, $"{AgentUiMode.MachineArgument} {AgentUiMode.EditSettingsArgument}")
            {
                UseShellExecute = true,
                Verb = "runas",
            })?.Dispose();
            CloseRequested?.Invoke();
        }
        catch (Win32Exception)
        {
            // UAC prompt cancelled.
        }
    }
}
