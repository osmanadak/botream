using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using Botream.Agent.Hosting;

namespace Botream.Agent.Sessions;

/// <summary>Who may receive the agent's identity: the agent's own tray app, in the session the agent serves.</summary>
/// <param name="ProcessId">The pipe client's process.</param>
/// <param name="Image">Its executable (full path), null when unreadable.</param>
/// <param name="SessionId">Its Windows session, null when unreadable.</param>
/// <param name="UserName">The account it runs as (from the pipe), null when unreadable.</param>
public sealed record IdentityClient(int ProcessId, string? Image, int? SessionId, string? UserName);

/// <summary>
/// The service's side of <see cref="IdentityPipe"/>. The identity file can only be read by SYSTEM
/// and Administrators; the tray app runs as the signed-in (standard) user, so it asks here. The
/// service answers only its own tray executable running in the session the agent serves (the one
/// it started the tray app in, or the session it would pick now), as that session's user.
/// </summary>
public sealed class IdentityPipeServer(
    ProtectedIdentityFile identity,
    SupervisorOptions options,
    SessionSupervisor supervisor,
    IWindowsSessions sessions,
    ILogger<IdentityPipeServer> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var first = true;
        while (!stoppingToken.IsCancellationRequested)
        {
            NamedPipeServerStream pipe;
            try
            {
                // The first instance must be ours: a pipe of that name someone created earlier is refused.
                pipe = NamedPipeServerStreamAcl.Create(IdentityPipe.Name, PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | (first ? PipeOptions.FirstPipeInstance : PipeOptions.None), 0, 0, Security());
                first = false;
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                logger.LogError("The identity pipe could not be opened ({Error}); the agent cannot connect until the service restarts", exception.Message);
                await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
                first = true;
                continue;
            }
            try
            {
                await pipe.WaitForConnectionAsync(stoppingToken);
            }
            catch (OperationCanceledException)
            {
                await pipe.DisposeAsync();
                break;
            }
            // Served one by one in the background; the next client can connect meanwhile.
            _ = Task.Run(() => ServeAsync(pipe, stoppingToken), stoppingToken);
        }
    }

    private async Task ServeAsync(NamedPipeServerStream pipe, CancellationToken stoppingToken)
    {
        await using var _ = pipe;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(IdentityPipe.Timeout);
        try
        {
            var client = Describe(pipe);
            var refusal = Refusal(client, options.TrayExecutable, supervisor.TraySession, SessionSupervisor.PickSession(sessions.UserSessions()), sessions.UserSessions());
            var request = await IdentityPipe.ReadAsync<IdentityPipe.Request>(pipe, timeout.Token);
            if (refusal is not null)
            {
                logger.LogWarning("Refused the agent identity to process {Process} ({Image}, session {Session}, {User}): {Reason}", client.ProcessId, client.Image, client.SessionId, client.UserName, refusal);
                await IdentityPipe.WriteAsync(pipe, new IdentityPipe.Reply { Ok = false, Reason = refusal }, timeout.Token);
                return;
            }
            IdentityPipe.Reply reply;
            switch (request?.Op)
            {
                case "get":
                    var current = identity.Load();
                    reply = new IdentityPipe.Reply { Ok = true, MachineKey = current.MachineKey, Token = current.RegistrationToken, Secret = current.AgentSecret };
                    break;
                case "secret" when request.Secret is { Length: > 0 and <= 512 } secret:
                    identity.StoreSecret(secret);
                    logger.LogInformation("Stored the secret the server issued to this agent; the registration token is no longer kept");
                    reply = new IdentityPipe.Reply { Ok = true };
                    break;
                default:
                    reply = new IdentityPipe.Reply { Ok = false, Reason = "Unknown request" };
                    break;
            }
            await IdentityPipe.WriteAsync(pipe, reply, timeout.Token);
        }
        catch (Exception exception) when (exception is IOException or OperationCanceledException or System.Text.Json.JsonException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            logger.LogDebug(exception, "Identity request failed");
        }
    }

    private static IdentityClient Describe(NamedPipeServerStream pipe)
    {
        var processId = IdentityPipe.ClientProcessId(pipe.SafePipeHandle);
        string? user;
        try
        {
            user = pipe.GetImpersonationUserName();
        }
        catch (IOException)
        {
            user = null;
        }
        return new IdentityClient(processId, IdentityPipe.ProcessImage(processId), IdentityPipe.SessionOf(processId), user);
    }

    /// <summary>Why <paramref name="client"/> may not have the identity, or null when it may.</summary>
    /// <param name="client">The program that connected to the pipe.</param>
    /// <param name="trayExecutable">The installed tray app.</param>
    /// <param name="traySession">The session the service started the running tray app in.</param>
    /// <param name="servedSession">The session the agent belongs in now.</param>
    /// <param name="userSessions">Signed-in sessions (to learn their users).</param>
    public static string? Refusal(IdentityClient client, string trayExecutable, int? traySession, UserSession? servedSession, IReadOnlyList<UserSession> userSessions)
    {
        if (client.Image is null || !string.Equals(Path.GetFullPath(client.Image), Path.GetFullPath(trayExecutable), StringComparison.OrdinalIgnoreCase))
        {
            return "Only the Botream Agent tray app of this installation may ask";
        }
        if (client.SessionId is not { } session || (session != traySession && session != servedSession?.Id))
        {
            return "The agent does not serve this Windows session";
        }
        var sessionUser = userSessions.FirstOrDefault(entry => entry.Id == session)?.User;
        if (sessionUser is null || client.UserName is null || !SameAccount(sessionUser, client.UserName))
        {
            return "The asking program does not run as the session's user";
        }
        return null;
    }

    /// <summary>DOMAIN\user and user (the pipe reports one or the other) of the same account.</summary>
    private static bool SameAccount(string sessionUser, string pipeUser)
    {
        static string Name(string account) => account[(account.LastIndexOf('\\') + 1)..];
        return pipeUser.Contains('\\')
            ? string.Equals(sessionUser, pipeUser, StringComparison.OrdinalIgnoreCase)
            : string.Equals(Name(sessionUser), pipeUser, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// SYSTEM owns the pipe (the tray app checks that) and Administrators may use it; signed-in
    /// users may connect, and the checks above decide who gets an answer.
    /// </summary>
    private static PipeSecurity Security()
    {
        var security = new PipeSecurity();
        var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        security.SetOwner(system);
        security.AddAccessRule(new PipeAccessRule(system, PipeAccessRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.InteractiveSid, null), PipeAccessRights.ReadWrite | PipeAccessRights.Synchronize, AccessControlType.Allow));
        return security;
    }
}
