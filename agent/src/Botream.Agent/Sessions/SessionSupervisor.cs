namespace Botream.Agent.Sessions;

/// <summary>What the supervisor starts, and how it learns the machine's mode.</summary>
/// <param name="TrayExecutable">Full path of Botream.Agent.UI.exe.</param>
/// <param name="IsUnattended">Reads the robot-machine setting (it can change while the service runs).</param>
public sealed record SupervisorOptions(string TrayExecutable, Func<bool> IsUnattended)
{
    /// <summary>Tells the tray app to use the machine's settings and identity.</summary>
    public const string TrayArguments = "--machine";
}

/// <summary>
/// Keeps the agent (the tray app) running on the desktop of the signed-in user. The service itself
/// runs in session 0, which has no desktop, so the tray app does the work: it connects to the
/// server and runs tasks. Called every few seconds by <see cref="SupervisorService"/>:
/// <list type="bullet">
/// <item>starts the tray app in the active user session when it is not running anywhere;</item>
/// <item>when the user exits it, leaves it closed until the next sign-in — except on a robot
/// machine, where it is always started again;</item>
/// <item>restarts it after a crash, waiting longer after each one;</item>
/// <item>on a robot machine, moves a disconnected remote session back to the console, so
/// the desktop stays unlocked and usable after an RDP window is closed.</item>
/// </list>
/// </summary>
public sealed class SessionSupervisor(IWindowsSessions sessions, IUserProcessLauncher launcher, SupervisorOptions options, TimeProvider time, ILogger<SessionSupervisor> logger)
{
    /// <summary>A tray app that ran this long counts as healthy: the next crash starts the backoff over.</summary>
    public static readonly TimeSpan StableAfter = TimeSpan.FromMinutes(2);

    /// <summary>Delay before the robot machine's tray app is started again after a normal exit.</summary>
    public static readonly TimeSpan RobotRestartDelay = TimeSpan.FromSeconds(5);

    private static readonly TimeSpan[] CrashBackoff = [TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(60)];
    private static readonly TimeSpan ReconnectRetry = TimeSpan.FromSeconds(30);

    private IUserProcess? _tray;
    private int _traySession;
    private DateTimeOffset _trayStartedAt;
    private int _crashes;
    private DateTimeOffset _notBefore = DateTimeOffset.MinValue;
    private DateTimeOffset _nextReconnect = DateTimeOffset.MinValue;

    /// <summary>The session in which the user closed the tray app; it stays closed there.</summary>
    private int? _closedByUserIn;

    /// <summary>The session of the tray app this service started and that still runs, or null.</summary>
    public int? TraySession => _tray is { ExitCode: null } ? _traySession : null;

    public void Tick()
    {
        var now = time.GetUtcNow();
        var unattended = options.IsUnattended();
        ObserveExit(now, unattended);

        var userSessions = sessions.UserSessions();
        if (_closedByUserIn is { } closed && !userSessions.Any(session => session.Id == closed)) _closedByUserIn = null;

        var target = PickSession(userSessions);
        if (target is null)
        {
            if (unattended) ReconnectToConsole(userSessions, now);
            return;
        }
        if (_tray is not null || _closedByUserIn == target.Id || now < _notBefore) return;
        if (launcher.SessionsRunning(options.TrayExecutable).Count > 0) return;

        try
        {
            _tray = launcher.Start(target.Id, options.TrayExecutable, SupervisorOptions.TrayArguments);
            _traySession = target.Id;
            _trayStartedAt = now;
            logger.LogInformation("Started the agent for {User} (session {Session}, process {Process})", target.User, target.Id, _tray.ProcessId);
        }
        catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or IOException)
        {
            _notBefore = now + NextBackoff();
            logger.LogWarning("Could not start the agent for {User} (session {Session}): {Error}", target.User, target.Id, exception.Message);
        }
    }

    /// <summary>The session the agent belongs in: the active one, the console's if several are.</summary>
    public static UserSession? PickSession(IReadOnlyList<UserSession> userSessions) =>
        userSessions.Where(session => session.IsActive).OrderByDescending(session => session.IsConsole).ThenBy(session => session.Id).FirstOrDefault();

    private void ObserveExit(DateTimeOffset now, bool unattended)
    {
        if (_tray?.ExitCode is not { } exitCode) return;
        var ranFor = now - _trayStartedAt;
        _tray.Dispose();
        _tray = null;
        if (ranFor >= StableAfter) _crashes = 0;

        if (exitCode != 0)
        {
            var delay = NextBackoff();
            _notBefore = now + delay;
            logger.LogWarning("The agent exited with code {Code} after {Seconds:0} s; starting it again in {Delay:0} s", exitCode, ranFor.TotalSeconds, delay.TotalSeconds);
        }
        else if (unattended)
        {
            _notBefore = now + RobotRestartDelay;
            logger.LogInformation("The agent was closed; starting it again (unattended robot machine)");
        }
        else
        {
            _closedByUserIn = _traySession;
            logger.LogInformation("The agent was closed in session {Session}; it starts again at the next sign-in", _traySession);
        }
    }

    private TimeSpan NextBackoff() => CrashBackoff[Math.Min(_crashes++, CrashBackoff.Length - 1)];

    private void ReconnectToConsole(IReadOnlyList<UserSession> userSessions, DateTimeOffset now)
    {
        if (now < _nextReconnect) return;
        var disconnected = userSessions.Where(session => session.IsDisconnected).OrderBy(session => session.Id).FirstOrDefault();
        var console = sessions.ConsoleSessionId();
        if (disconnected is null || console is null || disconnected.Id == console) return;

        _nextReconnect = now + ReconnectRetry;
        try
        {
            sessions.ConnectToConsole(disconnected.Id, console.Value);
            logger.LogInformation("Moved the disconnected session of {User} (session {Session}) back to the console", disconnected.User, disconnected.Id);
        }
        catch (System.ComponentModel.Win32Exception exception)
        {
            logger.LogWarning("Could not move the session of {User} to the console: {Error}", disconnected.User, exception.Message);
        }
    }
}

/// <summary>Runs <see cref="SessionSupervisor"/> for the lifetime of the Windows service.</summary>
public sealed class SupervisorService(SessionSupervisor supervisor, ILogger<SupervisorService> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(3);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("Botream Agent service started");
        using var timer = new PeriodicTimer(Interval);
        do
        {
            try
            {
                supervisor.Tick();
            }
            catch (Exception exception)
            {
                // Never let one bad tick — or a failing log target — stop the service.
                try
                {
                    logger.LogError(exception, "Session check failed");
                }
                catch (Exception)
                {
                    // Nothing left to report to.
                }
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
    }
}
