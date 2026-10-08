using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Triggers;

namespace Task1.Agent.Hosting.Triggers;

/// <summary>A trigger this agent watches, as the server sends it (<c>triggers:sync</c>).</summary>
public sealed record WatchedTrigger(int Id, string Type, string Name, JsonElement Config)
{
    /// <summary>Same id and same settings: the watcher can stay as it is.</summary>
    public string Key => $"{Id}:{Type}:{Config.GetRawText()}";

    public string Text(string name, string fallback = "") =>
        Config.ValueKind == JsonValueKind.Object && Config.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() ?? fallback : fallback;

    public bool Flag(string name) => Config.ValueKind == JsonValueKind.Object && Config.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;

    public int Number(string name, int fallback) =>
        Config.ValueKind == JsonValueKind.Object && Config.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetInt32() : fallback;
}

/// <summary>What happened when an event was sent: null when the server could not be reached.</summary>
public sealed record TriggerFireReply(bool Ok, string? Status, string? ExecutionId, string? Reason);

/// <summary>The server side of triggers (the connection; a fake in tests).</summary>
public interface ITriggerServer
{
    Task<TriggerFireReply?> FireAsync(int triggerId, Dictionary<string, object?> data, CancellationToken cancellationToken);

    Task<CredentialSecret> MailCredentialAsync(int triggerId, CancellationToken cancellationToken);

    Task ReportProblemAsync(int triggerId, string? message, CancellationToken cancellationToken);
}

/// <summary>Looks into a mailbox (MailTriggerCheck; a fake in tests).</summary>
public delegate Task<int> MailCheck(MailTriggerSettings settings, CredentialSecret secret, Func<Dictionary<string, object?>, Task<bool>> handle, CancellationToken cancellationToken);

/// <summary>
/// Runs the watchers of the triggers the server gives this agent: folders (FileSystemWatcher),
/// mailboxes (checked every few seconds) and key combinations. Each event goes to the server, which
/// starts the task here (or queues it while the agent is busy). Events that cannot reach the server
/// wait here and are sent again, for up to an hour.
/// </summary>
public sealed class TriggerHost : IDisposable
{
    private static readonly TimeSpan PendingLimit = TimeSpan.FromHours(1);
    private const int PendingMax = 500;

    private readonly ITriggerServer _server;
    private readonly AgentActivityLog _activity;
    private readonly ILogger _logger;
    private readonly IHotkeyRegistry? _hotkeys;
    private readonly MailCheck _mailCheck;
    private readonly object _gate = new();
    private readonly Dictionary<int, (string Key, IDisposable Watcher)> _watchers = [];
    private readonly ConcurrentQueue<(WatchedTrigger Trigger, Dictionary<string, object?> Data, DateTimeOffset At)> _pending = new();
    private readonly Timer _retry;

    public TriggerHost(ITriggerServer server, AgentActivityLog activity, ILogger<TriggerHost> logger, IHotkeyRegistry? hotkeys = null, MailCheck? mailCheck = null)
    {
        _server = server;
        _activity = activity;
        _logger = logger;
        _hotkeys = hotkeys;
        _mailCheck = mailCheck ?? MailTriggerCheck.RunAsync;
        _retry = new Timer(_ => _ = SendPendingAsync(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
    }

    /// <summary>How long a folder watcher waits for a new file to be complete (tests use less).</summary>
    public TimeSpan FileReadyTimeout { get; init; } = TimeSpan.FromMinutes(2);

    /// <summary>Events waiting for the server.</summary>
    public int Pending => _pending.Count;

    /// <summary>Sends the waiting events now (also done every 15 s).</summary>
    public Task FlushAsync() => SendPendingAsync();

    /// <summary>The triggers watched now (ids).</summary>
    public IReadOnlyCollection<int> Watched
    {
        get
        {
            lock (_gate) return [.. _watchers.Keys];
        }
    }

    /// <summary><c>triggers:sync</c>: starts new watchers, stops removed ones, restarts changed ones.</summary>
    public void Apply(IReadOnlyList<WatchedTrigger> triggers)
    {
        lock (_gate)
        {
            var wanted = triggers.ToDictionary(trigger => trigger.Id);
            foreach (var (id, (key, watcher)) in _watchers.ToList())
            {
                if (wanted.TryGetValue(id, out var trigger) && trigger.Key == key) continue;
                watcher.Dispose();
                _watchers.Remove(id);
            }
            foreach (var trigger in triggers)
            {
                if (_watchers.ContainsKey(trigger.Id)) continue;
                try
                {
                    _watchers[trigger.Id] = (trigger.Key, Start(trigger));
                    _activity.Add(ExecutionLogLevel.Info, $"Watching trigger '{trigger.Name}' ({trigger.Type})");
                }
                catch (Exception exception)
                {
                    _logger.LogWarning(exception, "Trigger {TriggerId} could not start", trigger.Id);
                    Problem(trigger, exception.Message);
                }
            }
        }
    }

    public static IReadOnlyList<WatchedTrigger> Parse(JsonElement payload) =>
        payload.TryGetProperty("triggers", out var list) && list.ValueKind == JsonValueKind.Array
            ? list.EnumerateArray().Select(item => new WatchedTrigger(
                item.GetProperty("id").GetInt32(),
                item.GetProperty("type").GetString() ?? string.Empty,
                item.TryGetProperty("name", out var name) ? name.GetString() ?? string.Empty : string.Empty,
                item.TryGetProperty("config", out var config) ? config.Clone() : default)).ToList()
            : [];

    private IDisposable Start(WatchedTrigger trigger) => trigger.Type switch
    {
        "file" => new FolderWatcher(this, trigger),
        "mail" => new MailboxWatcher(this, trigger),
        "hotkey" => StartHotkey(trigger),
        _ => throw new InvalidOperationException($"This agent does not know '{trigger.Type}' triggers; update it"),
    };

    private IDisposable StartHotkey(WatchedTrigger trigger)
    {
        var hotkey = HotkeyParser.Parse(trigger.Text("keys"), out var error) ?? throw new InvalidOperationException(error);
        if (_hotkeys is null) throw new InvalidOperationException("Key combinations need the Botream Agent tray app on the machine");
        var registration = _hotkeys.Register(hotkey, () => _ = FireAsync(trigger, new Dictionary<string, object?>
        {
            ["Keys"] = hotkey.Text,
            ["Machine"] = Environment.MachineName,
            ["UserName"] = Environment.UserName,
            ["Time"] = DateTime.Now,
        }), out error);
        if (registration is null) throw new InvalidOperationException($"Windows did not give the key combination {hotkey.Text} to the agent: {error}");
        Problem(trigger, null);
        return registration;
    }

    /// <summary>Sends an event; when the server cannot be reached it waits here and is sent again.</summary>
    internal async Task FireAsync(WatchedTrigger trigger, Dictionary<string, object?> data, DateTimeOffset? at = null)
    {
        TriggerFireReply? reply;
        try
        {
            reply = await _server.FireAsync(trigger.Id, data, CancellationToken.None);
        }
        catch (Exception exception)
        {
            _logger.LogWarning(exception, "Trigger {TriggerId} event could not be sent", trigger.Id);
            reply = null;
        }
        if (reply is null)
        {
            if (_pending.Count < PendingMax) _pending.Enqueue((trigger, data, at ?? DateTimeOffset.Now));
            return;
        }
        _activity.Add(
            reply.Ok && reply.Status != "Failed" ? ExecutionLogLevel.Info : ExecutionLogLevel.Warning,
            reply.Ok ? $"Trigger '{trigger.Name}': {reply.Status?.ToLowerInvariant()}{(reply.ExecutionId is null ? string.Empty : $" (execution {reply.ExecutionId})")}" : $"Trigger '{trigger.Name}' did not start: {reply.Reason}");
    }

    /// <summary>Whether the server answered (the event is then done with, whatever the answer).</summary>
    internal async Task<bool> TryFireAsync(WatchedTrigger trigger, Dictionary<string, object?> data)
    {
        TriggerFireReply? reply;
        try
        {
            reply = await _server.FireAsync(trigger.Id, data, CancellationToken.None);
        }
        catch (Exception exception)
        {
            _logger.LogWarning(exception, "Trigger {TriggerId} event could not be sent", trigger.Id);
            return false;
        }
        if (reply is null) return false;
        _activity.Add(reply.Ok ? ExecutionLogLevel.Info : ExecutionLogLevel.Warning, reply.Ok ? $"Trigger '{trigger.Name}': {reply.Status?.ToLowerInvariant()}" : $"Trigger '{trigger.Name}' did not start: {reply.Reason}");
        return true;
    }

    private async Task SendPendingAsync()
    {
        var count = _pending.Count;
        for (var i = 0; i < count && _pending.TryDequeue(out var item); i++)
        {
            bool watched;
            lock (_gate) watched = _watchers.ContainsKey(item.Trigger.Id);
            // Dropped: the trigger is gone, or the event is too old to matter.
            if (!watched || DateTimeOffset.Now - item.At > PendingLimit) continue;
            await FireAsync(item.Trigger, item.Data, item.At);
        }
    }

    /// <summary>Shown on the Triggers page; null clears an earlier problem.</summary>
    internal void Problem(WatchedTrigger trigger, string? message)
    {
        if (message is not null) _activity.Add(ExecutionLogLevel.Warning, $"Trigger '{trigger.Name}': {message}");
        _ = _server.ReportProblemAsync(trigger.Id, message, CancellationToken.None).ContinueWith(task => _logger.LogDebug(task.Exception, "Reporting a trigger problem failed"), TaskContinuationOptions.OnlyOnFaulted);
    }

    internal Task<CredentialSecret> MailCredentialAsync(WatchedTrigger trigger, CancellationToken cancellationToken) => _server.MailCredentialAsync(trigger.Id, cancellationToken);

    internal MailCheck MailCheck => _mailCheck;

    internal ILogger Logger => _logger;

    public void Dispose()
    {
        _retry.Dispose();
        lock (_gate)
        {
            foreach (var (_, watcher) in _watchers.Values) watcher.Dispose();
            _watchers.Clear();
        }
    }
}

/// <summary>
/// A file trigger: a FileSystemWatcher on the folder. A new file is sent once it is complete (it
/// can be opened, its size no longer grows); a folder that does not exist (yet) is looked for again
/// every half minute.
/// </summary>
internal sealed class FolderWatcher : IDisposable
{
    private readonly TriggerHost _host;
    private readonly WatchedTrigger _trigger;
    private readonly string _folder;
    private readonly string _filter;
    private readonly string _event;
    private readonly ConcurrentDictionary<string, DateTime> _recent = new(StringComparer.OrdinalIgnoreCase);
    private readonly CancellationTokenSource _stop = new();
    private FileSystemWatcher? _watcher;
    private Timer? _lookAgain;

    public FolderWatcher(TriggerHost host, WatchedTrigger trigger)
    {
        _host = host;
        _trigger = trigger;
        _folder = Environment.ExpandEnvironmentVariables(trigger.Text("folder"));
        _filter = trigger.Text("filter", "*.*") is { Length: > 0 } filter ? filter : "*.*";
        _event = trigger.Text("event", "created");
        TryWatch();
    }

    private void TryWatch()
    {
        if (_stop.IsCancellationRequested) return;
        if (!Directory.Exists(_folder))
        {
            _host.Problem(_trigger, $"The folder {_folder} does not exist on this machine (looking again every 30 s)");
            _lookAgain ??= new Timer(_ => { if (_watcher is null) TryWatch(); }, null, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(30));
            return;
        }
        var watcher = new FileSystemWatcher(_folder, _filter)
        {
            IncludeSubdirectories = _trigger.Flag("subfolders"),
            NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size,
            InternalBufferSize = 64 * 1024,
        };
        switch (_event)
        {
            case "changed":
                watcher.Changed += (_, e) => Seen(e.FullPath, "changed");
                break;
            case "deleted":
                watcher.Deleted += (_, e) => Seen(e.FullPath, "deleted");
                break;
            default:
                watcher.Created += (_, e) => Seen(e.FullPath, "created");
                // A file renamed into the filter (e.g. "x.tmp" → "x.pdf") is a new file too.
                watcher.Renamed += (_, e) => Seen(e.FullPath, "created");
                break;
        }
        watcher.Error += (_, e) =>
        {
            _host.Logger.LogWarning(e.GetException(), "Folder watcher of trigger {TriggerId} failed", _trigger.Id);
            watcher.Dispose();
            _watcher = null;
            TryWatch();
        };
        watcher.EnableRaisingEvents = true;
        _watcher = watcher;
        _host.Problem(_trigger, null);
    }

    private void Seen(string path, string kind)
    {
        // Windows reports one save as several events: one event per file per two seconds.
        var now = DateTime.UtcNow;
        if (_recent.TryGetValue(path, out var last) && now - last < TimeSpan.FromSeconds(2)) return;
        _recent[path] = now;
        if (_recent.Count > 1000) foreach (var old in _recent.Where(entry => now - entry.Value > TimeSpan.FromMinutes(1)).ToList()) _recent.TryRemove(old.Key, out _);
        _ = Task.Run(async () =>
        {
            if (kind != "deleted")
            {
                if (Directory.Exists(path)) return; // folders are not files
                if (!await ReadyAsync(path)) return;
            }
            await _host.FireAsync(_trigger, Describe(path, kind));
        });
    }

    /// <summary>The file can be opened and its size stays the same for half a second (the writer has finished).</summary>
    private async Task<bool> ReadyAsync(string path)
    {
        var until = DateTime.UtcNow + _host.FileReadyTimeout;
        long size = -1;
        while (DateTime.UtcNow < until && !_stop.IsCancellationRequested)
        {
            try
            {
                if (!File.Exists(path)) return false;
                using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read)) { }
                var current = new FileInfo(path).Length;
                if (current == size) return true;
                size = current;
            }
            catch (IOException)
            {
                // Still being written.
            }
            catch (UnauthorizedAccessException)
            {
                return false;
            }
            await Task.Delay(500);
        }
        return false;
    }

    private Dictionary<string, object?> Describe(string path, string kind)
    {
        var info = new FileInfo(path);
        return new Dictionary<string, object?>
        {
            ["Path"] = path,
            ["Name"] = info.Name,
            ["Folder"] = info.DirectoryName,
            ["Extension"] = info.Extension,
            ["Size"] = kind == "deleted" || !info.Exists ? null : (decimal)info.Length,
            ["Event"] = kind,
            ["Time"] = DateTime.Now,
        };
    }

    public void Dispose()
    {
        _stop.Cancel();
        _lookAgain?.Dispose();
        _watcher?.Dispose();
        _watcher = null;
    }
}

/// <summary>
/// A mail trigger: the mailbox is checked every few seconds; each matching unread mail is sent and
/// marked read. The credential is fetched once (it is fetched again after a sign-in failure).
/// </summary>
internal sealed class MailboxWatcher : IDisposable
{
    private readonly TriggerHost _host;
    private readonly WatchedTrigger _trigger;
    private readonly MailTriggerSettings _settings;
    private readonly CancellationTokenSource _stop = new();
    private CredentialSecret? _secret;
    private string? _problem;

    public MailboxWatcher(TriggerHost host, WatchedTrigger trigger)
    {
        _host = host;
        _trigger = trigger;
        _settings = new MailTriggerSettings(
            trigger.Text("server"),
            trigger.Number("port", 993),
            trigger.Text("security", "ssl"),
            trigger.Text("authType", "password"),
            trigger.Text("tenant") is { Length: > 0 } tenant ? tenant : null,
            trigger.Text("mailbox") is { Length: > 0 } mailbox ? mailbox : null,
            trigger.Text("folder", "INBOX"),
            trigger.Text("fromContains") is { Length: > 0 } from ? from : null,
            trigger.Text("subjectContains") is { Length: > 0 } subject ? subject : null);
        var interval = TimeSpan.FromSeconds(Math.Clamp(trigger.Number("intervalSeconds", 60), 15, 3600));
        _ = Task.Run(() => LoopAsync(interval));
    }

    /// <summary>Exposed for tests: one look into the mailbox.</summary>
    internal async Task CheckAsync(CancellationToken cancellationToken)
    {
        try
        {
            _secret ??= await _host.MailCredentialAsync(_trigger, cancellationToken);
            await _host.MailCheck(_settings, _secret, message => _host.TryFireAsync(_trigger, message), cancellationToken);
            Report(null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            // A changed password is fetched again next time.
            _secret = null;
            Report(exception.Message);
        }
    }

    private async Task LoopAsync(TimeSpan interval)
    {
        try
        {
            while (!_stop.IsCancellationRequested)
            {
                await CheckAsync(_stop.Token);
                await Task.Delay(interval, _stop.Token);
            }
        }
        catch (OperationCanceledException)
        {
            // Stopped.
        }
    }

    /// <summary>Problems are reported when they start and when they end, not at every check.</summary>
    private void Report(string? problem)
    {
        if (problem == _problem) return;
        _problem = problem;
        _host.Problem(_trigger, problem);
    }

    public void Dispose() => _stop.Cancel();
}
