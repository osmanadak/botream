using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Task1.Agent.Hosting;
using Task1.Agent.UI.Services;

namespace Task1.Agent.UI.ViewModels;

/// <summary>Server URL, agent name, registration token and auto-start. Saving reconnects.</summary>
public sealed partial class SettingsViewModel : ObservableObject
{
    private readonly AgentConnection _connection;

    public SettingsViewModel(AgentConnection connection)
    {
        _connection = connection;
        var settings = connection.Settings;
        _serverUrl = settings.ServerUrl;
        _agentName = settings.AgentName;
        _startWithWindows = settings.StartWithWindows;
        HasStoredToken = settings.RegistrationToken.Length > 0;
    }

    /// <summary>Raised after a successful save so the window can close.</summary>
    public event Action? Saved;

    /// <summary>The token is never shown again; an empty box keeps the stored one.</summary>
    public bool HasStoredToken { get; }

    public string TokenPlaceholder => HasStoredToken ? "Saved (leave empty to keep it)" : "Paste the server's AGENT_REGISTRATION_TOKEN";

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

        var settings = _connection.Settings.Clone();
        settings.ServerUrl = url.TrimEnd('/');
        settings.AgentName = AgentName.Trim();
        settings.StartWithWindows = StartWithWindows;
        if (!string.IsNullOrWhiteSpace(NewToken)) settings.RegistrationToken = NewToken.Trim();

        Error = null;
        AutoStart.Apply(settings.StartWithWindows);
        await _connection.ApplySettingsAsync(settings);
        Saved?.Invoke();
    }
}
