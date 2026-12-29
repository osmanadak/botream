using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Services;

namespace Botream.Agent.UI.ViewModels;

/// <summary>
/// Server URL, agent name, registration token and auto-start (saving reconnects), and the
/// tray app's language (stored per user when chosen). An installed
/// agent's settings belong to the machine: standard users see them and can ask for elevation.
/// </summary>
public sealed partial class SettingsViewModel : ObservableObject
{
    private readonly AgentConnection _connection;
    private readonly AgentSettingsStore _store;
    private readonly AgentUiMode _mode;
    private readonly LanguagePreference _languagePreference = LanguagePreference.ForCurrentUser();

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
        // After the server issued the agent its own secret the token is dropped: the agent is still registered.
        HasStoredToken = settings.RegistrationToken.Length > 0 || settings.AgentSecret.Length > 0;
        Unattended = settings.Unattended;
        _language = _languagePreference.Load();
    }

    /// <summary>One entry of the language list.</summary>
    public sealed record LanguageOption(UiLanguage Value, string Label);

    /// <summary>Language names are shown in their own language, so a user can always find theirs.</summary>
    public IReadOnlyList<LanguageOption> Languages { get; } =
    [
        new(UiLanguage.Automatic, Loc.T("Automatic (Windows language)")),
        new(UiLanguage.English, "English"),
        new(UiLanguage.Turkish, "Türkçe"),
    ];

    /// <summary>
    /// The language is the signed-in user's own choice, so anyone may change it, also where the
    /// connection settings belong to the machine. The elevated editor (perhaps another account) does not show it.
    /// </summary>
    public bool ShowLanguage => !_mode.EditSettings;

    /// <summary>The tray app's language; stored as soon as it is chosen, used from the next start.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(LanguageChanged))]
    private UiLanguage _language;

    /// <summary>True when the choice means another language than the one shown now (the restart hint).</summary>
    public bool LanguageChanged => Loc.Resolve(Language, CultureInfo.CurrentUICulture) != Loc.Language;

    partial void OnLanguageChanged(UiLanguage value)
    {
        try
        {
            _languagePreference.Save(value);
        }
        catch (Exception exception) when (exception is System.IO.IOException or UnauthorizedAccessException)
        {
            Error = Loc.T("The language could not be saved: {reason}", ("reason", exception.Message));
        }
    }

    /// <summary>Raised after a successful save, or once the elevated editor took over, so the window can close.</summary>
    public event Action? CloseRequested;

    /// <summary>The token is never shown again; an empty box keeps the stored one.</summary>
    public bool HasStoredToken { get; }

    public string TokenPlaceholder => HasStoredToken ? Loc.T("Saved (leave empty to keep it)") : Loc.T("Paste the server's AGENT_REGISTRATION_TOKEN");

    public string TokenHint => _mode.Machine
        ? Loc.T("Ask your administrator. It is stored encrypted on this machine.")
        : Loc.T("Ask your administrator. It is stored encrypted for your Windows account.");

    public bool CanEdit => _mode.CanEditSettings;

    /// <summary>Installed agents are started by the BotreamAgent service, not by the Run key.</summary>
    public bool ShowStartWithWindows => !_mode.Machine;

    public bool ShowMachineNote => _mode.Machine;

    public bool ShowChangeAsAdministrator => !_mode.CanEditSettings;

    public bool Unattended { get; }

    public string MachineNote => Unattended
        ? Loc.T("These settings apply to every user of this machine. It is set up as an unattended robot: Windows signs in automatically and the agent is always kept running.")
        : Loc.T("These settings apply to every user of this machine. The Botream Agent service starts the agent when someone signs in.");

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
            Error = Loc.T("Enter the server address, e.g. {example}", ("example", "http://rpa-server:3000"));
            return;
        }
        if (string.IsNullOrWhiteSpace(AgentName) || AgentName.Trim().Length > 100)
        {
            Error = Loc.T("Enter an agent name (at most 100 characters)");
            return;
        }
        if (!HasStoredToken && string.IsNullOrWhiteSpace(NewToken))
        {
            Error = Loc.T("Enter the registration token");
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
            Error = Loc.T("Only an administrator can change this machine's settings.");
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
