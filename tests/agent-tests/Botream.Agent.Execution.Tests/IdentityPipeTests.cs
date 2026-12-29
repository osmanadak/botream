using Botream.Agent.Sessions;

namespace Botream.Agent.Execution.Tests;

public class IdentityPipeTests
{
    private const string Tray = @"C:\Program Files\Botream Agent\Botream.Agent.UI.exe";
    private static readonly UserSession Robot = new(1, @"ROBOT-PC\robot", IsActive: true, IsDisconnected: false, IsConsole: true);
    private static readonly UserSession Visitor = new(3, @"COMPANY\visitor", IsActive: true, IsDisconnected: false, IsConsole: false);
    private static readonly UserSession[] Sessions = [Robot, Visitor];

    private static string? Refusal(IdentityClient client, int? traySession = 1) =>
        IdentityPipeServer.Refusal(client, Tray, traySession, SessionSupervisor.PickSession(Sessions), Sessions);

    [Fact]
    public void Gives_the_identity_to_the_agents_own_tray_app_in_its_session()
    {
        Assert.Null(Refusal(new IdentityClient(10, Tray, 1, @"ROBOT-PC\robot")));
        // The pipe may report the account without its domain; letter case does not matter.
        Assert.Null(Refusal(new IdentityClient(10, Tray.ToUpperInvariant(), 1, "robot")));
        // The session the service would start the agent in now, before it did.
        Assert.Null(Refusal(new IdentityClient(10, Tray, 1, "robot"), traySession: null));
    }

    [Fact]
    public void Refuses_other_programs_other_sessions_and_other_accounts()
    {
        // Another program (a copy of the tray app elsewhere, a script) in the right session.
        Assert.Contains("tray app", Refusal(new IdentityClient(10, @"C:\Users\robot\Downloads\Botream.Agent.UI.exe", 1, "robot")));
        Assert.Contains("tray app", Refusal(new IdentityClient(10, null, 1, "robot")));
        // The real tray app, started by another user in their own (remote) session.
        Assert.Contains("session", Refusal(new IdentityClient(11, Tray, 3, @"COMPANY\visitor")));
        Assert.Contains("session", Refusal(new IdentityClient(11, Tray, null, "robot")));
        // Started in the agent's session under another account (runas).
        Assert.Contains("user", Refusal(new IdentityClient(12, Tray, 1, @"COMPANY\visitor")));
        Assert.Contains("user", Refusal(new IdentityClient(12, Tray, 1, null)));
    }
}
