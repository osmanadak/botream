using System.ComponentModel;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

namespace Botream.Agent.Hosting;

/// <summary>
/// What proves this agent to the server: the machine key (one per installation), the shared
/// registration token (only until the server issued the agent its own secret) and that secret.
/// </summary>
public sealed record AgentIdentity(string MachineKey, string RegistrationToken, string AgentSecret)
{
    public static AgentIdentity Empty { get; } = new(string.Empty, string.Empty, string.Empty);
}

/// <summary>Where an installed agent keeps its identity (the service's protected file, or the service itself over a pipe).</summary>
public interface IAgentIdentityStore
{
    AgentIdentity Load();

    /// <summary>
    /// Keeps the secret the server issued and forgets the registration token: from now on the
    /// secret proves the agent (re-registering needs the token again, see the Agents page).
    /// </summary>
    void StoreSecret(string secret);
}

/// <summary>
/// %ProgramData%\Botream\identity.dat: the machine's identity, readable only by SYSTEM and
/// Administrators (protected with DPAPI for the machine besides). Used by the BotreamAgent service,
/// the installer's <c>configure</c> and elevated copies of the tray app; a standard user's tray app
/// gets the identity from the service over <see cref="IdentityPipe"/>.
/// </summary>
public sealed class ProtectedIdentityFile(string path) : IAgentIdentityStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Botream.Agent.Identity");
    private readonly object _gate = new();

    public const string FileName = "identity.dat";

    public static ProtectedIdentityFile ForMachine() => new(Path.Combine(MachineDataFolder.Path, FileName));

    public string FilePath => path;

    public AgentIdentity Load()
    {
        lock (_gate)
        {
            if (!File.Exists(path)) return AgentIdentity.Empty;
            try
            {
                var json = ProtectedData.Unprotect(File.ReadAllBytes(path), Entropy, DataProtectionScope.LocalMachine);
                var stored = JsonSerializer.Deserialize<Stored>(json) ?? new Stored();
                return new AgentIdentity(stored.MachineKey ?? string.Empty, stored.Token ?? string.Empty, stored.Secret ?? string.Empty);
            }
            catch (Exception exception) when (exception is CryptographicException or JsonException)
            {
                // Copied from another machine or damaged: the agent has to be configured again.
                return AgentIdentity.Empty;
            }
        }
    }

    public void Save(AgentIdentity identity)
    {
        lock (_gate)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var bytes = ProtectedData.Protect(
                JsonSerializer.SerializeToUtf8Bytes(new Stored { MachineKey = identity.MachineKey, Token = identity.RegistrationToken, Secret = identity.AgentSecret }),
                Entropy,
                DataProtectionScope.LocalMachine);
            // Written with its access rules from the first byte, then moved over the old file (a
            // move keeps them), so the identity is never readable by Users, not even for a moment.
            var temp = path + ".new";
            if (File.Exists(temp)) File.Delete(temp);
            using (var stream = new FileInfo(temp).Create(FileMode.CreateNew, FileSystemRights.Write | FileSystemRights.ReadData, FileShare.None, 4096, FileOptions.WriteThrough, Security(includeWriter: true)))
            {
                stream.Write(bytes);
            }
            File.Move(temp, path, overwrite: true);
        }
    }

    public void StoreSecret(string secret)
    {
        lock (_gate)
        {
            var current = Load();
            Save(current with { AgentSecret = secret, RegistrationToken = secret.Length > 0 ? string.Empty : current.RegistrationToken });
        }
    }

    /// <summary>
    /// SYSTEM and Administrators only; nothing inherited from the folder (where Users may read).
    /// <paramref name="includeWriter"/>: also the account writing it (an elevated administrator's own
    /// account, so it can move its new file into place); the service's next start removes that again.
    /// </summary>
    public static FileSecurity Security(bool includeWriter = false)
    {
        var security = new FileSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        var sids = new List<SecurityIdentifier> { new(WellKnownSidType.LocalSystemSid, null), new(WellKnownSidType.BuiltinAdministratorsSid, null) };
        using var writer = WindowsIdentity.GetCurrent();
        if (includeWriter && writer.User is { } user && !sids.Contains(user)) sids.Add(user);
        foreach (var sid in sids) security.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl, AccessControlType.Allow));
        return security;
    }

    private sealed class Stored
    {
        public string? MachineKey { get; set; }

        public string? Token { get; set; }

        public string? Secret { get; set; }
    }
}

/// <summary>
/// The service's identity pipe: a standard user's tray app asks the BotreamAgent service (which can
/// read <see cref="ProtectedIdentityFile"/>) for the identity, and hands it the secret the server
/// issues. One JSON line each way. The service answers only the agent's own tray app in the
/// session the agent serves; the tray app talks only to a pipe the service (SYSTEM) owns.
/// </summary>
public static class IdentityPipe
{
    public const string Name = "Botream.Agent.Identity";

    public const string ServiceExecutableName = "Botream.Agent.exe";

    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    /// <summary>A request: <c>get</c>, or <c>secret</c> with <see cref="Secret"/>.</summary>
    public sealed class Request
    {
        public string? Op { get; set; }

        public string? Secret { get; set; }
    }

    public sealed class Reply
    {
        public bool Ok { get; set; }

        public string? Reason { get; set; }

        public string? MachineKey { get; set; }

        public string? Token { get; set; }

        public string? Secret { get; set; }
    }

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static async Task WriteAsync<T>(Stream stream, T message, CancellationToken cancellationToken)
    {
        var line = JsonSerializer.SerializeToUtf8Bytes(message, Json);
        await stream.WriteAsync(line, cancellationToken);
        await stream.WriteAsync("\n"u8.ToArray(), cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    /// <summary>One line, at most 16 KB (identities are small).</summary>
    public static async Task<T?> ReadAsync<T>(Stream stream, CancellationToken cancellationToken)
    {
        var buffer = new List<byte>();
        var one = new byte[1];
        while (buffer.Count < 16 * 1024)
        {
            if (await stream.ReadAsync(one, cancellationToken) == 0) break;
            if (one[0] == (byte)'\n') break;
            buffer.Add(one[0]);
        }
        return buffer.Count == 0 ? default : JsonSerializer.Deserialize<T>(buffer.ToArray(), Json);
    }

    /// <summary>The full path of a process's image, or null when it cannot be read.</summary>
    public static string? ProcessImage(int processId)
    {
        var handle = OpenProcess(ProcessQueryLimitedInformation, false, processId);
        if (handle == IntPtr.Zero) return null;
        try
        {
            var text = new StringBuilder(1024);
            var size = text.Capacity;
            return QueryFullProcessImageNameW(handle, 0, text, ref size) ? text.ToString(0, size) : null;
        }
        finally
        {
            CloseHandle(handle);
        }
    }

    public static int? SessionOf(int processId) => ProcessIdToSessionId(processId, out var session) ? session : null;

    public static int ClientProcessId(SafePipeHandle pipe) =>
        GetNamedPipeClientProcessId(pipe, out var id) ? (int)id : throw new Win32Exception();

    private const int ProcessQueryLimitedInformation = 0x1000;

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out uint processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ProcessIdToSessionId(int processId, out int sessionId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(int access, [MarshalAs(UnmanagedType.Bool)] bool inherit, int processId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryFullProcessImageNameW(IntPtr process, int flags, StringBuilder name, ref int size);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr handle);
}

/// <summary>The tray app's side of <see cref="IdentityPipe"/> (a standard user cannot read the identity file).</summary>
public sealed class IdentityPipeClient(string pipeName = IdentityPipe.Name) : IAgentIdentityStore
{
    private static readonly SecurityIdentifier LocalSystem = new(WellKnownSidType.LocalSystemSid, null);

    public AgentIdentity Load()
    {
        var reply = Exchange(new IdentityPipe.Request { Op = "get" });
        return new AgentIdentity(reply.MachineKey ?? string.Empty, reply.Token ?? string.Empty, reply.Secret ?? string.Empty);
    }

    public void StoreSecret(string secret) => Exchange(new IdentityPipe.Request { Op = "secret", Secret = secret });

    private IdentityPipe.Reply Exchange(IdentityPipe.Request request) => Task.Run(() => ExchangeAsync(request)).GetAwaiter().GetResult();

    private async Task<IdentityPipe.Reply> ExchangeAsync(IdentityPipe.Request request)
    {
        using var cancel = new CancellationTokenSource(IdentityPipe.Timeout);
        // Identification: the service may learn who asks (not act as this user).
        using var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous, TokenImpersonationLevel.Identification);
        try
        {
            await pipe.ConnectAsync(cancel.Token);
        }
        catch (Exception exception) when (exception is OperationCanceledException or TimeoutException or IOException)
        {
            throw new IOException("The Botream Agent service is not running (it keeps this agent's identity); start the BotreamAgent service", exception);
        }
        // Someone else may have created a pipe of that name before the service: only the
        // service's own (owned by SYSTEM) gets the secret.
        var owner = pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier));
        if (owner is not SecurityIdentifier sid || sid != LocalSystem) throw new UnauthorizedAccessException("The identity pipe does not belong to the Botream Agent service");
        await IdentityPipe.WriteAsync(pipe, request, cancel.Token);
        var reply = await IdentityPipe.ReadAsync<IdentityPipe.Reply>(pipe, cancel.Token) ?? throw new IOException("The Botream Agent service did not answer");
        if (!reply.Ok) throw new UnauthorizedAccessException(reply.Reason ?? "The Botream Agent service refused");
        return reply;
    }
}
