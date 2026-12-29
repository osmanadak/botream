using System.Diagnostics;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using Botream.Agent.Hosting;

namespace Botream.Agent.Updates;

/// <summary>
/// Keeps an installed agent on the version its server offers. Asks the server every half hour
/// (GET /api/agents/update); when a newer MSI is there and no task runs, downloads it from that
/// server into a folder only SYSTEM and administrators can write, checks its SHA-256 and the build's
/// signature (<see cref="UpdatePackageSignature"/>; and, when this agent is code-signed, that the
/// package is signed by the same publisher), holds it open against changes and starts a silent
/// msiexec. The installer then stops this service, replaces the files and starts the new version.
/// Over plain http it updates only while AllowHttpUpdates is on (the installer's UPDATEOVERHTTP),
/// with a warning each time; the signature makes a package changed on the way useless anyway.
/// </summary>
public sealed class AgentUpdater(AgentSettingsStore store, ILogger<AgentUpdater> logger) : BackgroundService
{
    private static readonly TimeSpan FirstCheck = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan WhileBusy = TimeSpan.FromMinutes(5);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromMinutes(10) };
    private (Version Version, DateTimeOffset At)? _lastAttempt;
    /// <summary>The package being installed, held open so it cannot be swapped under msiexec.</summary>
    private FileStream? _installerLock;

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

        // The package runs as LocalSystem: over plain http anyone on the network path could replace it.
        if (server.Scheme == Uri.UriSchemeHttp)
        {
            if (!settings.AllowHttpUpdates)
            {
                logger.LogWarning("Version {Version} is available, but updates over http are turned off for this agent (UPDATEOVERHTTP=0); use an https server address", info!.Installer!.Version);
                return UpdateDecision.None;
            }
            logger.LogWarning("Updating over plain http from {Server}: use an https server address so the package cannot be replaced on the way", server);
        }

        var installer = info!.Installer!;
        _lastAttempt = (Version.Parse(installer.Version), DateTimeOffset.UtcNow);
        var download = new Uri(server, installer.Url.TrimStart('/'));
        // From the agent's own server only (an absolute address elsewhere, or http instead of https, is refused).
        if (Uri.Compare(download, server, UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) != 0)
        {
            throw new InvalidDataException($"The server offered the update from another address ({download.GetLeftPart(UriPartial.Authority)})");
        }
        logger.LogInformation("Updating the agent from {Current} to {Version}", CurrentVersion, installer.Version);
        var (msi, sha256) = await DownloadAsync(download, installer, cancellationToken);
        try
        {
            // Signed on the build machine, over the very bytes held open for msiexec: neither the
            // network nor whoever controls the server's downloads folder can make such a package.
            if (UpdatePackageCheck.Problem(installer, sha256, msi.Length) is { } unsigned) throw new InvalidDataException(unsigned);
            if (UpdateSignature.Check(Environment.ProcessPath, msi.Name) is { } problem) throw new InvalidDataException(problem);
            StartInstaller(msi, installer.Version);
        }
        catch
        {
            await msi.DisposeAsync();
            throw;
        }
        return decision;
    }

    /// <summary>
    /// Downloads the package and returns it opened for reading with others allowed to read only,
    /// with its SHA-256: from the checks until the installer has it, nobody can change the file.
    /// </summary>
    private async Task<(FileStream Stream, string Sha256)> DownloadAsync(Uri url, AgentInstaller installer, CancellationToken cancellationToken)
    {
        var folder = CreateProtectedFolder(Path.Combine(DataDir, "updates"));
        var path = Path.Combine(folder, $"Botream-Agent-{installer.Version}.msi");
        using (var response = await _http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancellationToken))
        {
            response.EnsureSuccessStatusCode();
            await using var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            await response.Content.CopyToAsync(file, cancellationToken);
        }

        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try
        {
            var hash = Convert.ToHexString(await SHA256.HashDataAsync(stream, cancellationToken));
            if (!hash.Equals(installer.Sha256, StringComparison.OrdinalIgnoreCase) || stream.Length != installer.SizeBytes)
            {
                throw new InvalidDataException($"The downloaded {installer.FileName} does not match what the server announced (SHA-256 or size)");
            }
            return (stream, hash);
        }
        catch
        {
            await stream.DisposeAsync();
            throw;
        }
    }

    /// <summary>
    /// Runs as LocalSystem, so what it installs must not be replaceable by a standard user: the
    /// folder is recreated with access for SYSTEM and administrators only. A folder someone
    /// recreated in between (they may create folders in ProgramData) fails the update.
    /// </summary>
    internal static string CreateProtectedFolder(string path)
    {
        if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        if (Directory.Exists(path)) throw new IOException($"{path} could not be removed");
        new DirectoryInfo(path).Create(MachineDataFolder.FolderSecurity(usersRead: false));
        var security = new DirectoryInfo(path).GetAccessControl();
        if (!MachineDataFolder.IsTrustedOwner(path) || !security.AreAccessRulesProtected)
        {
            throw new UnauthorizedAccessException($"{path} was created by someone else meanwhile; the update is not installed");
        }
        return path;
    }

    /// <summary>Not awaited: the installer stops this service on its way (and with it the lock on the package).</summary>
    private void StartInstaller(FileStream msi, string version)
    {
        var logs = MachineDataFolder.CreateProtected(Path.Combine(DataDir, "logs")).FullName;
        var log = Path.Combine(logs, $"agent-update-{version}.log");
        var msiexec = Path.Combine(Environment.SystemDirectory, "msiexec.exe");
        var start = new ProcessStartInfo(msiexec) { UseShellExecute = false, CreateNoWindow = true };
        foreach (var argument in new[] { "/i", msi.Name, "/qn", "/norestart", "/l*v", log }) start.ArgumentList.Add(argument);
        using var process = Process.Start(start);
        _installerLock?.Dispose();
        _installerLock = msi;
        logger.LogInformation("Started the installer for {Version} (log: {Log})", version, log);
    }

    public override void Dispose()
    {
        _installerLock?.Dispose();
        _http.Dispose();
        base.Dispose();
    }
}
