using System.ComponentModel;
using System.Runtime.InteropServices;
using static Botream.Agent.Sessions.NativeMethods;

namespace Botream.Agent.Sessions;

/// <summary>A Windows logon session with a signed-in user.</summary>
public sealed record UserSession(int Id, string User, bool IsActive, bool IsDisconnected, bool IsConsole);

/// <summary>Reads the machine's sessions (Terminal Services API); needs to run as the service (LocalSystem).</summary>
public interface IWindowsSessions
{
    IReadOnlyList<UserSession> UserSessions();

    /// <summary>The physical console's session (the sign-in screen when nobody is signed in there), or null.</summary>
    int? ConsoleSessionId();

    /// <summary>Moves a (disconnected) session to the console, as <c>tscon</c> does.</summary>
    void ConnectToConsole(int sessionId, int consoleSessionId);
}

public sealed class WindowsSessions : IWindowsSessions
{
    public IReadOnlyList<UserSession> UserSessions()
    {
        if (!WTSEnumerateSessionsW(IntPtr.Zero, 0, 1, out var buffer, out var count)) throw new Win32Exception();
        try
        {
            var console = ConsoleSessionId();
            var size = Marshal.SizeOf<WtsSessionInfo>();
            var sessions = new List<UserSession>();
            for (var i = 0; i < count; i++)
            {
                var info = Marshal.PtrToStructure<WtsSessionInfo>(buffer + i * size);
                // Session 0 is where services run; nobody signs in there.
                if (info.SessionId == 0) continue;
                var user = Query(info.SessionId, WtsInfoClass.UserName);
                if (string.IsNullOrEmpty(user)) continue;
                var domain = Query(info.SessionId, WtsInfoClass.DomainName);
                sessions.Add(new UserSession(
                    info.SessionId,
                    string.IsNullOrEmpty(domain) ? user : $"{domain}\\{user}",
                    info.State == WtsConnectState.Active,
                    info.State == WtsConnectState.Disconnected,
                    info.SessionId == console));
            }
            return sessions;
        }
        finally
        {
            WTSFreeMemory(buffer);
        }
    }

    public int? ConsoleSessionId()
    {
        var id = WTSGetActiveConsoleSessionId();
        return id == NoConsoleSession ? null : id;
    }

    public void ConnectToConsole(int sessionId, int consoleSessionId)
    {
        // As LocalSystem no password is needed.
        if (!WTSConnectSessionW(sessionId, consoleSessionId, string.Empty, wait: true)) throw new Win32Exception();
    }

    private static string? Query(int sessionId, WtsInfoClass infoClass)
    {
        if (!WTSQuerySessionInformationW(IntPtr.Zero, sessionId, infoClass, out var buffer, out _)) return null;
        try
        {
            return Marshal.PtrToStringUni(buffer);
        }
        finally
        {
            WTSFreeMemory(buffer);
        }
    }
}
