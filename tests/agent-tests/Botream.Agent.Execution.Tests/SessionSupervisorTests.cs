using System.ComponentModel;
using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Hosting;
using Botream.Agent.Sessions;

namespace Botream.Agent.Execution.Tests;

public class SessionSupervisorTests
{
    private const string Tray = @"C:\Program Files\Botream Agent\Botream.Agent.UI.exe";

    private readonly FakeSessions _sessions = new();
    private readonly FakeLauncher _launcher = new();
    private readonly ManualTime _time = new();
    private bool _unattended;

    private SessionSupervisor Create() =>
        new(_sessions, _launcher, new SupervisorOptions(Tray, () => _unattended), _time, NullLogger<SessionSupervisor>.Instance);

    [Fact]
    public void Starts_the_agent_in_the_active_session_with_the_machine_switch()
    {
        _sessions.Users.Add(new UserSession(2, @"PC\robot", IsActive: true, IsDisconnected: false, IsConsole: true));

        Create().Tick();

        var started = Assert.Single(_launcher.Started);
        Assert.Equal((2, Tray, "--machine"), (started.Session, started.Executable, started.Arguments));
    }

    [Fact]
    public void Does_nothing_while_nobody_is_signed_in_or_the_agent_already_runs()
    {
        var supervisor = Create();
        supervisor.Tick();
        Assert.Empty(_launcher.Started);

        _sessions.Users.Add(new UserSession(2, @"PC\user", true, false, true));
        _launcher.Running.Add(2);
        supervisor.Tick();
        Assert.Empty(_launcher.Started);
    }

    [Fact]
    public void Prefers_the_console_when_several_sessions_are_active()
    {
        _sessions.Users.Add(new UserSession(3, @"PC\remote", true, false, false));
        _sessions.Users.Add(new UserSession(5, @"PC\local", true, false, true));
        _sessions.Users.Add(new UserSession(4, @"PC\away", false, true, false));

        Assert.Equal(5, SessionSupervisor.PickSession(_sessions.Users)!.Id);
    }

    [Fact]
    public void A_workstation_agent_closed_by_the_user_stays_closed_until_the_next_sign_in()
    {
        _sessions.Users.Add(new UserSession(2, @"PC\user", true, false, true));
        var supervisor = Create();
        supervisor.Tick();
        _launcher.Started[0].Process.Exit(0);

        _time.Advance(TimeSpan.FromMinutes(5));
        supervisor.Tick();
        Assert.Single(_launcher.Started);

        // Signed out and in again: a new session.
        _sessions.Users.Clear();
        supervisor.Tick();
        _sessions.Users.Add(new UserSession(3, @"PC\user", true, false, true));
        supervisor.Tick();
        Assert.Equal(2, _launcher.Started.Count);
        Assert.Equal(3, _launcher.Started[1].Session);
    }

    [Fact]
    public void A_robot_agent_is_started_again_after_a_normal_exit()
    {
        _unattended = true;
        _sessions.Users.Add(new UserSession(2, @"PC\robot", true, false, true));
        var supervisor = Create();
        supervisor.Tick();
        _launcher.Started[0].Process.Exit(0);

        supervisor.Tick();
        Assert.Single(_launcher.Started);

        _time.Advance(SessionSupervisor.RobotRestartDelay);
        supervisor.Tick();
        Assert.Equal(2, _launcher.Started.Count);
    }

    [Fact]
    public void Crashes_are_restarted_with_a_growing_delay_that_resets_after_a_stable_run()
    {
        _sessions.Users.Add(new UserSession(2, @"PC\user", true, false, true));
        var supervisor = Create();
        supervisor.Tick();

        // First crash: 2 s, second: 5 s.
        _launcher.Started[^1].Process.Exit(-1);
        supervisor.Tick();
        _time.Advance(TimeSpan.FromSeconds(2));
        supervisor.Tick();
        Assert.Equal(2, _launcher.Started.Count);

        _launcher.Started[^1].Process.Exit(-1);
        supervisor.Tick();
        _time.Advance(TimeSpan.FromSeconds(2));
        supervisor.Tick();
        Assert.Equal(2, _launcher.Started.Count);
        _time.Advance(TimeSpan.FromSeconds(3));
        supervisor.Tick();
        Assert.Equal(3, _launcher.Started.Count);

        // Ran long enough: back to 2 s.
        _time.Advance(SessionSupervisor.StableAfter);
        _launcher.Started[^1].Process.Exit(1);
        supervisor.Tick();
        _time.Advance(TimeSpan.FromSeconds(2));
        supervisor.Tick();
        Assert.Equal(4, _launcher.Started.Count);
    }

    [Fact]
    public void A_failed_start_is_retried_later()
    {
        _sessions.Users.Add(new UserSession(2, @"PC\user", true, false, true));
        _launcher.FailNext = true;
        var supervisor = Create();
        supervisor.Tick();
        Assert.Empty(_launcher.Started);

        supervisor.Tick();
        Assert.Empty(_launcher.Started);
        _time.Advance(TimeSpan.FromSeconds(2));
        supervisor.Tick();
        Assert.Single(_launcher.Started);
    }

    [Fact]
    public void A_robot_session_left_by_remote_desktop_is_moved_back_to_the_console()
    {
        _unattended = true;
        _sessions.Console = 1;
        _sessions.Users.Add(new UserSession(3, @"PC\robot", false, true, false));
        var supervisor = Create();

        supervisor.Tick();
        Assert.Equal([(3, 1)], _sessions.Moves);

        // Not retried at once.
        supervisor.Tick();
        Assert.Single(_sessions.Moves);
    }

    [Fact]
    public void A_workstation_session_left_by_remote_desktop_is_left_alone()
    {
        _sessions.Console = 1;
        _sessions.Users.Add(new UserSession(3, @"PC\user", false, true, false));

        Create().Tick();

        Assert.Empty(_sessions.Moves);
        Assert.Empty(_launcher.Started);
    }

    [Theory]
    [InlineData(@"CONTOSO\robot", "robot", "CONTOSO")]
    [InlineData("robot@contoso.com", "robot@contoso.com", "")]
    public void Parses_account_names(string account, string user, string domain)
    {
        Assert.Equal((user, domain), AutoLogon.ParseAccount(account));
    }

    [Theory]
    [InlineData("robot")]
    [InlineData(@".\robot")]
    public void Local_accounts_use_the_machine_name(string account)
    {
        Assert.Equal(("robot", Environment.MachineName), AutoLogon.ParseAccount(account));
    }

    [Fact]
    public void Settings_keep_the_robot_mode_and_compare_connections()
    {
        var path = Path.Combine(Path.GetTempPath(), $"botream-agent-{Guid.NewGuid():N}.json");
        try
        {
            var store = new AgentSettingsStore(path);
            var settings = store.Load();
            settings.ServerUrl = "http://rpa:3000";
            settings.RegistrationToken = "token";
            settings.Unattended = true;
            store.Save(settings);

            var loaded = store.Load();
            Assert.True(loaded.Unattended);
            Assert.True(loaded.SameConnectionAs(settings));

            loaded.Unattended = false;
            Assert.True(loaded.SameConnectionAs(settings));
            loaded.ServerUrl = "http://other:3000";
            Assert.False(loaded.SameConnectionAs(settings));
        }
        finally
        {
            File.Delete(path);
        }
    }

    private sealed class FakeSessions : IWindowsSessions
    {
        public List<UserSession> Users { get; } = [];

        public int? Console { get; set; }

        public List<(int Session, int Console)> Moves { get; } = [];

        public IReadOnlyList<UserSession> UserSessions() => [.. Users];

        public int? ConsoleSessionId() => Console;

        public void ConnectToConsole(int sessionId, int consoleSessionId) => Moves.Add((sessionId, consoleSessionId));
    }

    private sealed class FakeLauncher : IUserProcessLauncher
    {
        public List<(int Session, string Executable, string Arguments, FakeProcess Process)> Started { get; } = [];

        public HashSet<int> Running { get; } = [];

        public bool FailNext { get; set; }

        public IUserProcess Start(int sessionId, string executable, string arguments)
        {
            if (FailNext)
            {
                FailNext = false;
                throw new Win32Exception(1008);
            }
            var process = new FakeProcess(Started.Count + 100);
            Started.Add((sessionId, executable, arguments, process));
            return process;
        }

        // The supervisor tracks the processes it started itself; this is for copies started otherwise.
        public IReadOnlyCollection<int> SessionsRunning(string executable) => Running;
    }

    private sealed class FakeProcess(int id) : IUserProcess
    {
        public int ProcessId { get; } = id;

        public int? ExitCode { get; private set; }

        public void Exit(int code) => ExitCode = code;

        public void Dispose()
        {
        }
    }

    private sealed class ManualTime : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 9, 27, 12, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => _now;

        public void Advance(TimeSpan by) => _now += by;
    }
}
