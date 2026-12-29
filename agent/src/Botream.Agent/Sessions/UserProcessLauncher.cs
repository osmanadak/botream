using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using static Botream.Agent.Sessions.NativeMethods;

namespace Botream.Agent.Sessions;

/// <summary>A process the service started in a user's session.</summary>
public interface IUserProcess : IDisposable
{
    int ProcessId { get; }

    /// <summary>The exit code once the process has ended, null while it runs.</summary>
    int? ExitCode { get; }
}

/// <summary>Starts programs on a signed-in user's desktop and finds the ones already running.</summary>
public interface IUserProcessLauncher
{
    IUserProcess Start(int sessionId, string executable, string arguments);

    /// <summary>Sessions in which <paramref name="executable"/> (that exact file) is running.</summary>
    IReadOnlyCollection<int> SessionsRunning(string executable);
}

public sealed class UserProcessLauncher : IUserProcessLauncher
{
    public IUserProcess Start(int sessionId, string executable, string arguments)
    {
        if (!WTSQueryUserToken(sessionId, out var userToken)) throw new Win32Exception();
        var primaryToken = IntPtr.Zero;
        var environment = IntPtr.Zero;
        try
        {
            if (!DuplicateTokenEx(userToken, TokenAllAccess, IntPtr.Zero, SecurityImpersonation, TokenPrimary, out primaryToken)) throw new Win32Exception();
            if (!CreateEnvironmentBlock(out environment, primaryToken, inherit: false)) throw new Win32Exception();

            var startup = new StartupInfo { cb = System.Runtime.InteropServices.Marshal.SizeOf<StartupInfo>(), lpDesktop = @"winsta0\default" };
            var commandLine = new StringBuilder($"\"{executable}\" {arguments}");
            if (!CreateProcessAsUserW(primaryToken, executable, commandLine, IntPtr.Zero, IntPtr.Zero, false, CreateUnicodeEnvironment,
                    environment, Path.GetDirectoryName(executable)!, ref startup, out var process))
            {
                throw new Win32Exception();
            }
            CloseHandle(process.hThread);
            return new UserProcess(process.hProcess, process.dwProcessId);
        }
        finally
        {
            if (environment != IntPtr.Zero) DestroyEnvironmentBlock(environment);
            if (primaryToken != IntPtr.Zero) CloseHandle(primaryToken);
            CloseHandle(userToken);
        }
    }

    public IReadOnlyCollection<int> SessionsRunning(string executable)
    {
        var sessions = new HashSet<int>();
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(executable)))
        {
            using (process)
            {
                try
                {
                    if (string.Equals(process.MainModule?.FileName, executable, StringComparison.OrdinalIgnoreCase)) sessions.Add(process.SessionId);
                }
                catch (Exception exception) when (exception is Win32Exception or InvalidOperationException)
                {
                    // Exited meanwhile, or not inspectable.
                }
            }
        }
        return sessions;
    }

    private sealed class UserProcess(IntPtr handle, int processId) : IUserProcess
    {
        private IntPtr _handle = handle;

        public int ProcessId { get; } = processId;

        public int? ExitCode =>
            _handle != IntPtr.Zero && GetExitCodeProcess(_handle, out var code) && code != StillActive ? unchecked((int)code) : null;

        public void Dispose()
        {
            if (_handle == IntPtr.Zero) return;
            CloseHandle(_handle);
            _handle = IntPtr.Zero;
        }
    }
}
