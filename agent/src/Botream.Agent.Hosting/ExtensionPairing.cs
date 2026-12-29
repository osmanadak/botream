using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Botream.Agent.Hosting;

/// <summary>
/// Pairing of the browser extension with this agent. The loopback port is shared by every Windows
/// session of the machine, so on its first connection the extension gets a random key from the
/// agent and keeps it; later connections prove both sides know it (HMAC over two nonces), so the
/// extension never hands a page to another program listening on the port, and the agent knows the
/// extension it talks to. The agent keeps the keys of the signed-in user's browsers (DPAPI for that user).
/// </summary>
public sealed class ExtensionPairings
{
    private const int MaxPairings = 20;
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Botream.Agent.ExtensionPairings");
    private readonly object _gate = new();
    private readonly string? _path;
    private Dictionary<string, Pairing> _pairings;

    /// <param name="path">Where the keys are kept (protected for this Windows user); null: in memory only (tests).</param>
    public ExtensionPairings(string? path = null)
    {
        _path = path;
        _pairings = Read(path);
    }

    /// <summary>%LOCALAPPDATA%\Botream\extension-pairings.dat of the user the tray app runs as.</summary>
    public static ExtensionPairings ForCurrentUser() =>
        new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream", "extension-pairings.dat"));

    /// <summary>A new pairing for a browser that has none (the oldest is forgotten above <see cref="MaxPairings"/>).</summary>
    public (string Id, byte[] Key) Issue()
    {
        var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var key = RandomNumberGenerator.GetBytes(32);
        lock (_gate)
        {
            _pairings[id] = new Pairing(Convert.ToBase64String(key), DateTimeOffset.UtcNow);
            foreach (var old in _pairings.OrderByDescending(entry => entry.Value.UsedAt).Skip(MaxPairings).Select(entry => entry.Key).ToList()) _pairings.Remove(old);
            Write();
        }
        return (id, key);
    }

    /// <summary>The key of a pairing this agent issued, or null.</summary>
    public byte[]? KeyOf(string? id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        lock (_gate)
        {
            if (!_pairings.TryGetValue(id, out var pairing)) return null;
            _pairings[id] = pairing with { UsedAt = DateTimeOffset.UtcNow };
            return Convert.FromBase64String(pairing.Key);
        }
    }

    /// <summary>What one side sends to prove it knows the key: HMAC-SHA256 of its role and the two nonces (base64).</summary>
    public static string Proof(byte[] key, string role, string firstNonce, string secondNonce) =>
        Convert.ToBase64String(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes($"{role}|{firstNonce}|{secondNonce}")));

    /// <summary>Compares proofs in constant time.</summary>
    public static bool Matches(string expected, string? actual) =>
        actual is not null && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(actual));

    public static string NewNonce() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));

    private void Write()
    {
        if (_path is null) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
            File.WriteAllBytes(_path, ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(_pairings), Entropy, DataProtectionScope.CurrentUser));
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or CryptographicException)
        {
            // Kept in memory: the browser pairs again after the next restart.
        }
    }

    private static Dictionary<string, Pairing> Read(string? path)
    {
        try
        {
            if (path is not null && File.Exists(path))
            {
                return JsonSerializer.Deserialize<Dictionary<string, Pairing>>(ProtectedData.Unprotect(File.ReadAllBytes(path), Entropy, DataProtectionScope.CurrentUser)) ?? [];
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or CryptographicException or JsonException)
        {
            // Unreadable (another account's, damaged): browsers pair again.
        }
        return [];
    }

    private sealed record Pairing(string Key, DateTimeOffset UsedAt);
}

/// <summary>Decides whether the program on the other end of a loopback connection may use the bridge.</summary>
public interface IBridgePeers
{
    /// <summary>Why the connection from <paramref name="remote"/> to <paramref name="local"/> is refused, or null.</summary>
    string? Refusal(IPEndPoint remote, IPEndPoint local);
}

/// <summary>
/// Only Chrome or Edge (from their installation folders) running in the agent's own Windows session
/// may connect: another user's program on the shared loopback port is refused.
/// </summary>
public sealed class BrowserPeers : IBridgePeers
{
    private static readonly string[] Browsers = ["chrome.exe", "msedge.exe"];

    public string? Refusal(IPEndPoint remote, IPEndPoint local)
    {
        var processId = OwnerOf(remote, local);
        if (processId is null) return "the connecting program could not be identified";
        var session = IdentityPipe.SessionOf(processId.Value);
        if (session != System.Diagnostics.Process.GetCurrentProcess().SessionId) return $"process {processId} runs in another Windows session";
        var image = IdentityPipe.ProcessImage(processId.Value);
        return IsBrowser(image) ? null : $"process {processId} ({image ?? "unknown"}) is not Chrome or Edge";
    }

    /// <summary>chrome.exe or msedge.exe from Program Files, or a per-user Chrome in the user's local application data.</summary>
    public static bool IsBrowser(string? image)
    {
        if (image is null || !Browsers.Contains(Path.GetFileName(image), StringComparer.OrdinalIgnoreCase)) return false;
        var full = Path.GetFullPath(image);
        string[] roots =
        [
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        ];
        return roots.Any(root => root.Length > 0 && full.StartsWith(root.TrimEnd('\\') + '\\', StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>The process owning the client end (the remote address seen by the bridge) of a loopback IPv4 connection.</summary>
    private static int? OwnerOf(IPEndPoint remote, IPEndPoint local)
    {
        if (remote.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork) return null;
        var size = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref size, false, AfInet, TcpTableOwnerPidAll, 0);
        var buffer = Marshal.AllocHGlobal(size);
        try
        {
            if (GetExtendedTcpTable(buffer, ref size, false, AfInet, TcpTableOwnerPidAll, 0) != 0) return null;
            var count = Marshal.ReadInt32(buffer);
            var rowSize = Marshal.SizeOf<TcpRowOwnerPid>();
            for (var i = 0; i < count; i++)
            {
                var row = Marshal.PtrToStructure<TcpRowOwnerPid>(buffer + 4 + i * rowSize);
                // The client's side of the connection: its local end is the bridge's remote end.
                if (Port(row.LocalPort) == remote.Port && Port(row.RemotePort) == local.Port
                    && new IPAddress(row.LocalAddr).Equals(remote.Address) && new IPAddress(row.RemoteAddr).Equals(local.Address))
                {
                    return (int)row.OwningPid;
                }
            }
            return null;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private static int Port(uint networkOrder) => ((int)(networkOrder & 0xFF) << 8) | (int)((networkOrder >> 8) & 0xFF);

    private const int AfInet = 2;
    private const int TcpTableOwnerPidAll = 5;

    [StructLayout(LayoutKind.Sequential)]
    private struct TcpRowOwnerPid
    {
        public uint State;
        public uint LocalAddr;
        public uint LocalPort;
        public uint RemoteAddr;
        public uint RemotePort;
        public uint OwningPid;
    }

    [DllImport("iphlpapi.dll", SetLastError = true)]
    private static extern uint GetExtendedTcpTable(IntPtr table, ref int size, [MarshalAs(UnmanagedType.Bool)] bool sort, int addressFamily, int tableClass, uint reserved);
}
