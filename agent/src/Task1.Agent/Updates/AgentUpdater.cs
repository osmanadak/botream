using System.Diagnostics;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json;
using Task1.Agent.Hosting;

namespace Task1.Agent.Updates;

/// <summary>
/// Keeps an installed agent on the version its server offers. Asks the server every half hour
/// (GET /api/agents/update); when a newer MSI is there and no task runs, downloads it into a
/// folder only SYSTEM and administrators can write, checks its SHA-256 and starts a silent
/// msiexec. The installer then stops this service, replaces the files and starts the new version.
/// </summary>
public sealed class AgentUpdater(AgentSettingsStore store, ILogger<AgentUpdater> logger) : BackgroundService
{
    private static readonly TimeSpan FirstCheck = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan WhileBusy = TimeSpan.FromMinutes(5);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromMinutes(10) };
    private (Version Version, DateTimeOffset At)? _lastAttempt;

    public static Version CurrentVersion { get; } =
        Version.TryParse(typeof(AgentUpdater).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+', '-')[0], out var version)
            ? version
            : new Version(0, 0, 0);

    private static string DataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Botream");

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var wait = FirstCheck;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(wait, stoppingToken);
                wait = await CheckAsync(stoppingToken) == UpdateDecision.WaitUntilIdle ? WhileBusy : Interval;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception) when (exception is HttpRequestException or IOException or JsonException or TaskCanceledException or UnauthorizedAccessException or InvalidDataException)
            {
                logger.LogWarning("Update check failed: {Error}", exception.Message);
                wait = Interval;
            }
        }
    }

    private async Task<UpdateDecision> CheckAsync(CancellationToken cancellationToken)
    {
        var settings = store.Load();
        if (!settings.IsComplete) return UpdateDecision.None;
        var server = new Uri(settings.ServerUrl.TrimEnd('/') + "/");
        var info = await _http.GetFromJsonAsync<AgentUpdateInfo>(new Uri(server, "api/agents/update"), Json, cancellationToken);

        var decision = UpdatePolicy.Decide(CurrentVersion, info, ExecutionBusySignal.IsBusy(), _lastAttempt, DateTimeOffset.UtcNow);
        if (decision == UpdateDecision.WaitUntilIdle) logger.LogInformation("Version {Version} is available; updating once the running task has finished", info!.Installer!.Version);
        if (decision != UpdateDecision.Install) return decision;

        var installer = info!.Installer!;
        _lastAttempt = (Version.Parse(installer.Version), DateTimeOffset.UtcNow);
        logger.LogInformation("Updating the agent from {Current} to {Version}", CurrentVersion, installer.Version);
        var msi = await DownloadAsync(new Uri(server, installer.Url.TrimStart('/')), installer, cancellationToken);
        StartInstaller(msi, installer.Version);
        return decision;
    }

    private async Task<string> DownloadAsync(Uri url, AgentInstaller installer, CancellationToken cancellationToken)
    {
        var folder = CreateProtectedFolder(Path.Combine(DataDir, "updates"));
        var path = Path.Combine(folder, $"Botream-Agent-{installer.Version}.msi");
        using (var response = await _http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancellationToken))
        {
            response.EnsureSuccessStatusCode();
            await using var file = File.Create(path);
            await response.Content.CopyToAsync(file, cancellationToken);
        }

        await using var stream = File.OpenRead(path);
        var hash = Convert.ToHexString(await SHA256.HashDataAsync(stream, cancellationToken));
        if (!hash.Equals(installer.Sha256, StringComparison.OrdinalIgnoreCase) || stream.Length != installer.SizeBytes)
        {
            throw new InvalidDataException($"The downloaded {installer.FileName} does not match what the server announced (SHA-256 or size)");
        }
        return path;
    }

    /// <summary>
    /// Runs as LocalSystem, so what it installs must not be replaceable by a standard user: the
    /// folder is recreated with access for SYSTEM and administrators only.
    /// </summary>
    private static string CreateProtectedFolder(string path)
    {
        if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        foreach (var sid in new[] { WellKnownSidType.LocalSystemSid, WellKnownSidType.BuiltinAdministratorsSid })
        {
            security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid, null), FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        }
        new DirectoryInfo(path).Create(security);
        return path;
    }

    /// <summary>Not awaited: the installer stops this service on its way.</summary>
    private void StartInstaller(string msi, string version)
    {
        var logs = Directory.CreateDirectory(Path.Combine(DataDir, "logs")).FullName;
        var log = Path.Combine(logs, $"agent-update-{version}.log");
        var msiexec = Path.Combine(Environment.SystemDirectory, "msiexec.exe");
        using var process = Process.Start(new ProcessStartInfo(msiexec, $"/i \"{msi}\" /qn /norestart /l*v \"{log}\"") { UseShellExecute = false, CreateNoWindow = true });
        logger.LogInformation("Started the installer for {Version} (log: {Log})", version, log);
    }

    public override void Dispose()
    {
        _http.Dispose();
        base.Dispose();
    }
}
