using System.Collections;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;

namespace Botream.Agent.Execution.Variables;

/// <summary>
/// <c>$System$</c>: the built-in variable every task has, like Automation Anywhere's system
/// variables (<c>$System.Date$</c>, <c>$System.Machine$</c>, <c>$System.Clipboard$</c>…). A
/// read-only record whose fields are read when they are used, so the date is always current and
/// the processor is only measured when <c>CPUUsage</c> is asked for. The field names are the ones
/// of SYSTEM_VARIABLE_FIELDS in @botream/shared.
/// </summary>
public sealed class SystemVariables(TaskExecutionContext context) : IDictionary<string, object?>
{
    public const string Name = "System";

    /// <summary>Marks a field name that does not exist.</summary>
    private static readonly object Unknown = new();

    private static readonly string[] Fields =
    [
        "Date", "Year", "Month", "Day", "Hour", "Minute", "Second", "Millisecond", "DayOfWeek",
        "Machine", "UserName", "Domain", "OSName", "CPUUsage", "RAMUsage", "TotalRAM", "AvailableRAM",
        "Clipboard", "TempFolder", "DesktopFolder", "DocumentsFolder", "DownloadsFolder",
        "TaskName", "ExecutionId", "AgentName", "NewLine", "Tab",
    ];

    public bool TryGetValue(string key, [MaybeNullWhen(false)] out object? value)
    {
        var now = DateTime.Now;
        value = key.ToLowerInvariant() switch
        {
            "date" => now,
            "year" => (decimal)now.Year,
            "month" => (decimal)now.Month,
            "day" => (decimal)now.Day,
            "hour" => (decimal)now.Hour,
            "minute" => (decimal)now.Minute,
            "second" => (decimal)now.Second,
            "millisecond" => (decimal)now.Millisecond,
            "dayofweek" => now.DayOfWeek.ToString(),
            "machine" => Environment.MachineName,
            "username" => Environment.UserName,
            "domain" => Environment.UserDomainName,
            "osname" => OsName(),
            "cpuusage" => CpuUsage(),
            "ramusage" => Memory() is { } memory ? (decimal)memory.Load : null,
            "totalram" => Memory() is { } total ? (decimal)(total.TotalPhys / 1024 / 1024) : null,
            "availableram" => Memory() is { } available ? (decimal)(available.AvailPhys / 1024 / 1024) : null,
            "clipboard" => NativeClipboard.GetText(),
            "tempfolder" => Path.GetTempPath().TrimEnd(Path.DirectorySeparatorChar),
            "desktopfolder" => Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            "documentsfolder" => Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            "downloadsfolder" => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"),
            "taskname" => context.TaskName,
            "executionid" => context.ExecutionId,
            "agentname" => context.AgentName,
            "newline" => Environment.NewLine,
            "tab" => "\t",
            _ => Unknown,
        };
        if (ReferenceEquals(value, Unknown))
        {
            value = null;
            return false;
        }
        return true;
    }

    public object? this[string key]
    {
        get => TryGetValue(key, out var value) ? value : throw new KeyNotFoundException(key);
        set => throw ReadOnly();
    }

    public ICollection<string> Keys => Fields;

    /// <summary>Every field (reading them all, e.g. when the whole record is logged).</summary>
    public ICollection<object?> Values => Fields.Select(field => this[field]).ToList();

    public int Count => Fields.Length;

    public bool IsReadOnly => true;

    public bool ContainsKey(string key) => Fields.Contains(key, StringComparer.OrdinalIgnoreCase);

    public bool Contains(KeyValuePair<string, object?> item) => TryGetValue(item.Key, out var value) && Equals(value, item.Value);

    public IEnumerator<KeyValuePair<string, object?>> GetEnumerator() =>
        Fields.Select(field => new KeyValuePair<string, object?>(field, this[field])).GetEnumerator();

    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();

    public void CopyTo(KeyValuePair<string, object?>[] array, int arrayIndex)
    {
        foreach (var entry in this) array[arrayIndex++] = entry;
    }

    public void Add(string key, object? value) => throw ReadOnly();

    public void Add(KeyValuePair<string, object?> item) => throw ReadOnly();

    public bool Remove(string key) => throw ReadOnly();

    public bool Remove(KeyValuePair<string, object?> item) => throw ReadOnly();

    public void Clear() => throw ReadOnly();

    private static Engine.DslRuntimeException ReadOnly() => new($"${Name}$ is read-only");

    /// <summary>"Windows 11 Pro 24H2" (the registry still names Windows 11 "Windows 10": the build number tells).</summary>
    private static string OsName()
    {
        using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
        var product = key?.GetValue("ProductName") as string ?? RuntimeInformation.OSDescription;
        if (Environment.OSVersion.Version.Build >= 22000) product = product.Replace("Windows 10", "Windows 11", StringComparison.Ordinal);
        return key?.GetValue("DisplayVersion") is string display ? $"{product} {display}" : product;
    }

    /// <summary>Processor use of the whole computer over a quarter of a second, in percent.</summary>
    private static decimal? CpuUsage()
    {
        if (!GetSystemTimes(out var idle1, out var kernel1, out var user1)) return null;
        Thread.Sleep(250);
        if (!GetSystemTimes(out var idle2, out var kernel2, out var user2)) return null;
        var idle = idle2 - idle1;
        // Kernel time includes idle time.
        var total = kernel2 - kernel1 + (user2 - user1);
        return total <= 0 ? 0 : Math.Round((decimal)(total - idle) * 100 / total, 1);
    }

    private static MemoryStatus? Memory()
    {
        var status = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        return GlobalMemoryStatusEx(ref status) ? status : null;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus
    {
        public uint Length;
        public uint Load;
        public ulong TotalPhys;
        public ulong AvailPhys;
        public ulong TotalPageFile;
        public ulong AvailPageFile;
        public ulong TotalVirtual;
        public ulong AvailVirtual;
        public ulong AvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
}
