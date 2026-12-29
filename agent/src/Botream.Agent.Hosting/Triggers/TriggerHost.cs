using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Triggers;

namespace Botream.Agent.Hosting.Triggers;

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
    /// <summary>
    /// <paramref name="eventId"/> is the same each time one event is sent again (after an unanswered
    /// request), so the server starts the task once even when the first request did reach it.
    /// </summary>
    Task<TriggerFireReply?> FireAsync(int triggerId, string eventId, Dictionary<string, object?> data, CancellationToken cancellationToken);

    Task<CredentialSecret> MailCredentialAsync(int triggerId, CancellationToken cancellationToken);

    Task ReportProblemAsync(int triggerId, string? message, CancellationToken cancellationToken);
}

/// <summary>Looks into a mailbox (MailTriggerCheck; a fake in tests).</summary>
public delegate Task<int> MailCheck(MailTriggerSettings settings, CredentialSecret secret, Func<Dictionary<string, object?>, Task<bool>> handle, CancellationToken cancellationToken);

/// <summary>An event waiting for the server (kept on disk, so it survives a restart of the agent).</summary>
internal sealed record PendingEvent(int TriggerId, string EventId, Dictionary<string, object?> Data, DateTimeOffset At);

/// <summary>
/// Runs the watchers of the triggers the server gives this agent: folders (FileSystemWatcher),
/// mailboxes (checked every few seconds) and key combinations. Each event goes to the server, which
/// starts the task here (or queues it while the agent is busy). Events that cannot reach the server
/// wait here and are sent again, for up to an hour, also after the agent restarts. Folder triggers
/// remember until when they were watched, so files that arrived while the agent was not running are
/// sent when it watches again.
/// </summary>
public sealed class TriggerHost : IDisposable
{
    private static readonly TimeSpan PendingLimit = TimeSpan.FromHours(1);
    private const int PendingMax = 500;
    private const string PendingFile = "pending-events.json";
    private const string WatermarkFile = "folder-watermarks.json";

    private readonly ITriggerServer _server;
    private readonly AgentActivityLog _activity;
    private readonly ILogger _logger;
    private readonly IHotkeyRegistry? _hotkeys;
    private readonly MailCheck _mailCheck;
    private readonly object _gate = new();
    // Process-wide: a host that replaces another must not read a state file the other is still writing.
    private static readonly object FileGate = new();
    private readonly Dictionary<int, (string Key, WatchedTrigger Trigger, IDisposable Watcher)> _watchers = [];
    private readonly ConcurrentQueue<PendingEvent> _pending = new();
    // Folder trigger (WatchedTrigger.Key) → until when it was watched (UTC).
    private readonly ConcurrentDictionary<string, DateTime> _watermarks = new();
    private readonly Timer _retry;
    private readonly Timer _marks;
    private bool _loaded;
    // Waiting events are sent once the server said which triggers this agent watches.
    private volatile bool _synced;

    public TriggerHost(ITriggerServer server, AgentActivityLog activity, ILogger<TriggerHost> logger, IHotkeyRegistry? hotkeys = null, MailCheck? mailCheck = null)
    {
        _server = server;
        _activity = activity;
        _logger = logger;
        _hotkeys = hotkeys;
        _mailCheck = mailCheck ?? MailTriggerCheck.RunAsync;
        _retry = new Timer(_ => _ = SendPendingAsync(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
        _marks = new Timer(_ => MarkWatchedFolders(), null, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));
    }

    /// <summary>
    /// Where waiting events and folder watermarks are kept (%LOCALAPPDATA%\Botream\triggers for the
    /// agent); null keeps them only in memory.
    /// </summary>
    public string? StateFolder { get; init; }

    /// <summary>The default <see cref="StateFolder"/>: the signed-in user's, as the tray app runs the watchers.</summary>
    public static string DefaultStateFolder =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream", "triggers");

    /// <summary>How long a folder watcher waits for a new file to be complete (tests use less).</summary>
    public TimeSpan FileReadyTimeout { get; init; } = TimeSpan.FromMinutes(2);

    /// <summary>How often a folder watcher looks again for a folder it cannot watch (tests use less).</summary>
    public TimeSpan FolderRetryInterval { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>Creates the FileSystemWatcher of a folder trigger (folder, filter); tests make it fail.</summary>
    public Func<string, string, FileSystemWatcher> CreateFolderWatcher { get; init; } = (folder, filter) => new FileSystemWatcher(folder, filter);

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
            LoadState();
            var wanted = triggers.ToDictionary(trigger => trigger.Id);
            foreach (var (id, (key, _, watcher)) in _watchers.ToList())
            {
                if (wanted.TryGetValue(id, out var trigger) && trigger.Key == key) continue;
                watcher.Dispose();
                _watchers.Remove(id);
            }
            // A trigger removed or changed starts afresh: files that arrive while it is off are not its business.
            var keys = triggers.Select(trigger => trigger.Key).ToHashSet();
            foreach (var key in _watermarks.Keys.Where(key => !keys.Contains(key)).ToList()) _watermarks.TryRemove(key, out _);
            foreach (var trigger in triggers)
            {
                if (_watchers.ContainsKey(trigger.Id)) continue;
                try
                {
                    _watchers[trigger.Id] = (trigger.Key, trigger, Start(trigger));
                    _activity.Add(ExecutionLogLevel.Info, $"Watching trigger '{trigger.Name}' ({trigger.Type})");
                }
                catch (Exception exception)
                {
                    _logger.LogWarning(exception, "Trigger {TriggerId} could not start", trigger.Id);
                    Problem(trigger, exception.Message);
                }
            }
            SaveWatermarks();
            DeleteSnapshotsExcept(triggers.Where(trigger => trigger.Type == "file").Select(trigger => trigger.Id).ToHashSet());
        }
        _synced = true;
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
    internal async Task FireAsync(WatchedTrigger trigger, Dictionary<string, object?> data, DateTimeOffset? at = null, string? eventId = null)
    {
        eventId ??= Guid.NewGuid().ToString("N");
        TriggerFireReply? reply;
        try
        {
            reply = await _server.FireAsync(trigger.Id, eventId, data, CancellationToken.None);
        }
        catch (Exception exception)
        {
            _logger.LogWarning(exception, "Trigger {TriggerId} event could not be sent", trigger.Id);
            reply = null;
        }
        if (reply is null)
        {
            if (_pending.Count < PendingMax)
            {
                _pending.Enqueue(new PendingEvent(trigger.Id, eventId, data, at ?? DateTimeOffset.Now));
                SavePending();
            }
            else
            {
                _logger.LogWarning("Trigger {TriggerId} event dropped: {PendingMax} events are already waiting for the server", trigger.Id, PendingMax);
            }
            return;
        }
        _activity.Add(
            reply.Ok && reply.Status != "Failed" ? ExecutionLogLevel.Info : ExecutionLogLevel.Warning,
            reply.Ok ? $"Trigger '{trigger.Name}': {reply.Status?.ToLowerInvariant()}{(reply.ExecutionId is null ? string.Empty : $" (execution {reply.ExecutionId})")}" : $"Trigger '{trigger.Name}' did not start: {reply.Reason}");
    }

    /// <summary>
    /// Whether the server answered (the event is then done with, whatever the answer). A mail left
    /// unread is offered again at the next check with the same id (its folder and UID).
    /// </summary>
    internal async Task<bool> TryFireAsync(WatchedTrigger trigger, Dictionary<string, object?> data)
    {
        var eventId = data.TryGetValue("Id", out var uid) && uid is not null
            ? $"mail:{data.GetValueOrDefault("Folder")}:{uid}"
            : Guid.NewGuid().ToString("N");
        // The server takes ids of up to 100 characters (a long folder name is hashed).
        if (eventId.Length > 100) eventId = "mail:" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(eventId)));
        TriggerFireReply? reply;
        try
        {
            reply = await _server.FireAsync(trigger.Id, eventId, data, CancellationToken.None);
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
        // Until the first triggers:sync it is not known which triggers still exist.
        if (!_synced || _pending.IsEmpty) return;
        var count = _pending.Count;
        for (var i = 0; i < count && _pending.TryDequeue(out var item); i++)
        {
            WatchedTrigger? trigger;
            lock (_gate) trigger = _watchers.TryGetValue(item.TriggerId, out var watched) ? watched.Trigger : null;
            // Dropped: the trigger is gone, or the event is too old to matter.
            if (trigger is null) continue;
            if (DateTimeOffset.Now - item.At > PendingLimit)
            {
                _logger.LogWarning("Trigger {TriggerId} event dropped: the server could not be reached for an hour", item.TriggerId);
                continue;
            }
            await FireAsync(trigger, item.Data, item.At, item.EventId);
        }
        SavePending();
    }

    // ─── State kept on disk ───────────────────────────────────────────────

    private sealed record StoredEvent(int TriggerId, string EventId, JsonElement Data, DateTimeOffset At);

    /// <summary>Reads the waiting events and watermarks left by the previous run (once).</summary>
    private void LoadState()
    {
        if (_loaded) return;
        _loaded = true;
        if (StateFolder is null) return;
        var events = Read<List<StoredEvent>>(PendingFile) ?? [];
        foreach (var stored in events.Take(PendingMax - _pending.Count))
        {
            _pending.Enqueue(new PendingEvent(stored.TriggerId, stored.EventId, JsonValues.RecordFromJson(stored.Data), stored.At));
        }
        foreach (var (key, at) in Read<Dictionary<string, DateTime>>(WatermarkFile) ?? []) _watermarks.TryAdd(key, DateTime.SpecifyKind(at, DateTimeKind.Utc));
    }

    private void SavePending() =>
        Write(PendingFile, _pending.Select(item => new StoredEvent(item.TriggerId, item.EventId, JsonSerializer.SerializeToElement(JsonValues.ToJson(item.Data)), item.At)).ToList());

    private void SaveWatermarks() => Write(WatermarkFile, new Dictionary<string, DateTime>(_watermarks));

    /// <summary>The files a folder trigger saw (relative path → last write time ticks, UTC); null: too many to keep.</summary>
    private sealed record FolderSnapshot(string Key, Dictionary<string, long>? Files);

    private static string SnapshotFile(int triggerId) => $"folder-{triggerId}.json";

    /// <summary>The files a folder trigger saw when it was last watched with these settings (null: none kept).</summary>
    internal Dictionary<string, long>? ReadSnapshot(int triggerId, string key)
    {
        if (StateFolder is null) return null;
        var snapshot = Read<FolderSnapshot>(SnapshotFile(triggerId));
        return snapshot is { Files: { } files } && snapshot.Key == key ? new Dictionary<string, long>(files, StringComparer.OrdinalIgnoreCase) : null;
    }

    /// <summary>One file per trigger, so a busy folder rewrites only its own list.</summary>
    internal void WriteSnapshot(int triggerId, string key, Dictionary<string, long>? files) => Write(SnapshotFile(triggerId), new FolderSnapshot(key, files));

    /// <summary>Lists of folder triggers that are gone (deleted, or no longer this agent's).</summary>
    private void DeleteSnapshotsExcept(IReadOnlyCollection<int> triggerIds)
    {
        if (StateFolder is null || !Directory.Exists(StateFolder)) return;
        try
        {
            foreach (var path in Directory.EnumerateFiles(StateFolder, "folder-*.json"))
            {
                var id = Path.GetFileNameWithoutExtension(path)["folder-".Length..];
                if (int.TryParse(id, out var triggerId) && !triggerIds.Contains(triggerId)) File.Delete(path);
            }
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Old folder lists could not be removed");
        }
    }

    /// <summary>Until when a folder trigger was watched (null: never, or with other settings).</summary>
    internal DateTime? Watermark(string key) => _watermarks.TryGetValue(key, out var at) ? at : null;

    /// <summary>The folder trigger is watched now.</summary>
    internal void Mark(string key)
    {
        _watermarks[key] = DateTime.UtcNow;
        SaveWatermarks();
    }

    private void MarkWatchedFolders()
    {
        List<FolderWatcher> folders;
        lock (_gate) folders = _watchers.Values.Select(entry => entry.Watcher).OfType<FolderWatcher>().Where(folder => folder.IsWatching).ToList();
        if (folders.Count == 0) return;
        var now = DateTime.UtcNow;
        foreach (var folder in folders) _watermarks[folder.Key] = now;
        SaveWatermarks();
        foreach (var folder in folders) folder.SaveSnapshot();
    }

    private T? Read<T>(string name)
    {
        var path = Path.Combine(StateFolder!, name);
        try
        {
            string text;
            lock (FileGate)
            {
                if (!File.Exists(path)) return default;
                text = File.ReadAllText(path);
            }
            return JsonSerializer.Deserialize<T>(text);
        }
        catch (Exception exception)
        {
            // A damaged file (a crash while writing it) is started afresh.
            _logger.LogWarning(exception, "Trigger state {Path} could not be read; it is ignored", path);
            return default;
        }
    }

    /// <summary>Written to a temporary file first, so a crash never leaves half a file.</summary>
    private void Write<T>(string name, T value)
    {
        if (StateFolder is null) return;
        var path = Path.Combine(StateFolder, name);
        try
        {
            lock (FileGate)
            {
                Directory.CreateDirectory(StateFolder);
                var temporary = path + ".tmp";
                File.WriteAllText(temporary, JsonSerializer.Serialize(value));
                File.Move(temporary, path, overwrite: true);
            }
        }
        catch (Exception exception)
        {
            _logger.LogWarning(exception, "Trigger state {Path} could not be saved", path);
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
        _marks.Dispose();
        // The agent stops: the folders were watched until now (files after this are caught up next time).
        MarkWatchedFolders();
        lock (_gate)
        {
            foreach (var (_, _, watcher) in _watchers.Values) watcher.Dispose();
            _watchers.Clear();
        }
        // The waiting events as they are now, before the next run reads them.
        if (_loaded) SavePending();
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
    // Files waiting to be complete (later events for them are part of the same write) and files
    // just sent (Windows reports one save as several events, some after the file is closed).
    private readonly ConcurrentDictionary<string, byte> _inFlight = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, DateTime> _recent = new(StringComparer.OrdinalIgnoreCase);
    private readonly CancellationTokenSource _stop = new();
    private readonly object _gate = new();
    private FileSystemWatcher? _watcher;
    private Timer? _lookAgain;
    // A problem with single events (missed or unfinished files), cleared by the next file sent.
    private volatile bool _eventProblem;
    // The files last saved (relative path → last write ticks), so the next start can tell what was
    // added, changed or deleted meanwhile; replaced whole, never changed in place.
    private volatile Dictionary<string, long>? _snapshot;
    // False while a catch-up runs: the old list must stay until its differences are sent.
    private volatile bool _caughtUp = true;
    private readonly object _saveGate = new();
    private bool _tooManyLogged;

    /// <summary>Above this many files a folder keeps no list; the catch-up then goes by file times only.</summary>
    internal const int SnapshotMax = 200_000;

    public FolderWatcher(TriggerHost host, WatchedTrigger trigger)
    {
        _host = host;
        _trigger = trigger;
        _folder = Environment.ExpandEnvironmentVariables(trigger.Text("folder"));
        _filter = trigger.Text("filter", "*.*") is { Length: > 0 } filter ? filter : "*.*";
        _event = trigger.Text("event", "created");
        TryWatch();
    }

    /// <summary>Starts watching; whatever goes wrong is reported and tried again later (it runs on timer and watcher threads, where an exception would end the process).</summary>
    private void TryWatch()
    {
        lock (_gate)
        {
            if (_stop.IsCancellationRequested || _watcher is not null) return;
            var seconds = (int)_host.FolderRetryInterval.TotalSeconds;
            FileSystemWatcher? watcher = null;
            try
            {
                if (!Directory.Exists(_folder))
                {
                    LookAgainLater($"The folder {_folder} does not exist on this machine (looking again every {seconds} s)");
                    return;
                }
                watcher = _host.CreateFolderWatcher(_folder, _filter);
                watcher.IncludeSubdirectories = _trigger.Flag("subfolders");
                watcher.NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size;
                watcher.InternalBufferSize = 64 * 1024;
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
                        // A file renamed into the filter (e.g. "x.tmp" → "x.pdf") is a new file too; Windows
                        // also reports renames out of it ("a.pdf" → "a.pdf.done"), which are not.
                        watcher.Renamed += (_, e) => { if (MatchesFilter(e.FullPath)) Seen(e.FullPath, "created"); };
                        break;
                }
                var current = watcher;
                watcher.Error += (_, e) => Failed(current, e.GetException());
                watcher.EnableRaisingEvents = true;
                _watcher = watcher;
                _host.Problem(_trigger, null);
                // Watching again after a stop (agent closed, folder gone): send what happened meanwhile.
                var since = _host.Watermark(_trigger.Key);
                var before = _host.ReadSnapshot(_trigger.Id, _trigger.Key);
                _host.Mark(_trigger.Key);
                _snapshot = before;
                if (since is null && before is null)
                {
                    _caughtUp = true;
                    _ = Task.Run(SaveSnapshot);
                }
                else
                {
                    _caughtUp = false;
                    _ = Task.Run(() => CatchUpAsync(since, before));
                }
            }
            catch (Exception exception)
            {
                watcher?.Dispose();
                _host.Logger.LogWarning(exception, "Folder watcher of trigger {TriggerId} could not start", _trigger.Id);
                LookAgainLater($"The folder {_folder} cannot be watched: {exception.Message} (trying again every {seconds} s)");
            }
        }
    }

    private void LookAgainLater(string problem)
    {
        _host.Problem(_trigger, problem);
        _lookAgain ??= new Timer(_ => TryWatch(), null, _host.FolderRetryInterval, _host.FolderRetryInterval);
    }

    private void Failed(FileSystemWatcher watcher, Exception exception)
    {
        if (exception is InternalBufferOverflowException)
        {
            // The watcher keeps working; only the events of the burst are lost.
            _host.Logger.LogWarning(exception, "Folder watcher of trigger {TriggerId} missed changes", _trigger.Id);
            EventProblem($"Too many changes at once in {_folder}; some files may have been missed");
            return;
        }
        _host.Logger.LogWarning(exception, "Folder watcher of trigger {TriggerId} failed", _trigger.Id);
        lock (_gate)
        {
            if (_watcher != watcher) return;
            _watcher = null;
        }
        watcher.Dispose();
        TryWatch();
    }

    private void EventProblem(string message)
    {
        _eventProblem = true;
        _host.Problem(_trigger, message);
    }

    /// <summary>Whether a file name matches the filter the way FileSystemWatcher matches it.</summary>
    internal static bool MatchesFilter(string filter, string path)
    {
        if (filter is "*" or "*.*") return true;
        return System.IO.Enumeration.FileSystemName.MatchesSimpleExpression(filter, Path.GetFileName(path));
    }

    private bool MatchesFilter(string path) => MatchesFilter(_filter, path);

    /// <summary>The trigger's key (id and settings), under which its watermark is kept.</summary>
    public string Key => _trigger.Key;

    /// <summary>Whether the folder is being watched now (not while it is missing or failing).</summary>
    public bool IsWatching
    {
        get
        {
            lock (_gate) return _watcher is not null;
        }
    }

    private void Seen(string path, string kind)
    {
        if (Claim(path)) _ = Task.Run(() => SendAsync(path, kind));
    }

    /// <summary>Whether this path is not already on its way (one write raises several events).</summary>
    private bool Claim(string path)
    {
        var now = DateTime.UtcNow;
        if (_recent.TryGetValue(path, out var last) && now - last < TimeSpan.FromSeconds(2)) return false;
        if (!_inFlight.TryAdd(path, 0)) return false;
        if (_recent.Count > 1000) foreach (var old in _recent.Where(entry => now - entry.Value > TimeSpan.FromMinutes(1)).ToList()) _recent.TryRemove(old.Key, out _);
        return true;
    }

    private async Task SendAsync(string path, string kind, string? eventId = null)
    {
        try
        {
            // A delete has the id of the file's last known write, as the catch-up gives it.
            if (kind == "deleted" && eventId is null && _snapshot is { } known && known.TryGetValue(Relative(path), out var ticks)) eventId = DeleteEventId(path, ticks);
            if (kind != "deleted")
            {
                if (Directory.Exists(path)) return; // folders are not files
                var problem = await ReadyAsync(path);
                if (problem is not null)
                {
                    if (problem.Length > 0) EventProblem(problem);
                    return;
                }
                eventId = EventId(path, kind);
            }
            await _host.FireAsync(_trigger, Describe(path, kind), eventId: eventId);
            if (_eventProblem)
            {
                _eventProblem = false;
                _host.Problem(_trigger, null);
            }
        }
        catch (Exception exception)
        {
            _host.Logger.LogWarning(exception, "Trigger {TriggerId} could not send {Path}", _trigger.Id, path);
        }
        finally
        {
            _recent[path] = DateTime.UtcNow;
            _inFlight.TryRemove(path, out _);
        }
    }

    /// <summary>
    /// One write of one file has one id (path and last write time), so the server starts the task
    /// once when the live watcher and the catch-up both see it.
    /// </summary>
    private string EventId(string path, string kind) => HashId($"{_trigger.Id}|{kind}|{path.ToUpperInvariant()}|{File.GetLastWriteTimeUtc(path).Ticks}");

    private string DeleteEventId(string path, long lastWriteTicks) => HashId($"{_trigger.Id}|deleted|{path.ToUpperInvariant()}|{lastWriteTicks}");

    private static string HashId(string text) =>
        "file:" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(text)));

    private string Relative(string path) => Path.GetRelativePath(_folder, path);

    private List<FileInfo> ListFiles()
    {
        var options = new EnumerationOptions { RecurseSubdirectories = _trigger.Flag("subfolders"), IgnoreInaccessible = true, MatchType = MatchType.Win32 };
        return new DirectoryInfo(_folder).EnumerateFiles(_filter, options).ToList();
    }

    /// <summary>The list kept for the next start; null when the folder holds too many files.</summary>
    private Dictionary<string, long>? SnapshotOf(List<FileInfo> files)
    {
        if (files.Count > SnapshotMax)
        {
            if (!_tooManyLogged) _host.Logger.LogWarning("Trigger {TriggerId}: {Folder} holds more than {Max} files; files deleted or moved in while the agent is not running are not noticed", _trigger.Id, _folder, SnapshotMax);
            _tooManyLogged = true;
            return null;
        }
        var snapshot = new Dictionary<string, long>(files.Count, StringComparer.OrdinalIgnoreCase);
        foreach (var file in files) snapshot[Relative(file.FullName)] = file.LastWriteTimeUtc.Ticks;
        return snapshot;
    }

    /// <summary>Saves the folder's list (every minute and when the agent stops); written only when it changed.</summary>
    internal void SaveSnapshot()
    {
        if (!_caughtUp || !IsWatching) return;
        try
        {
            lock (_saveGate)
            {
                var files = SnapshotOf(ListFiles());
                var saved = _snapshot;
                if (files is not null && saved is not null && files.Count == saved.Count && files.All(file => saved.TryGetValue(file.Key, out var ticks) && ticks == file.Value)) return;
                _snapshot = files;
                _host.WriteSnapshot(_trigger.Id, _trigger.Key, files);
            }
        }
        catch (Exception exception)
        {
            _host.Logger.LogDebug(exception, "Trigger {TriggerId} could not list {Folder}", _trigger.Id, _folder);
        }
    }

    /// <summary>
    /// What happened while the folder was not watched (the agent was not running, the folder was
    /// gone), oldest first. With the list saved last time: files not on it are new (whatever their
    /// times; a file moved in keeps them), a different write time is a change, and files on it that
    /// are gone were deleted. Without a list (too many files, or saved by an older agent) it goes by
    /// times: created files count by the later of their creation and last write time (a copied file
    /// keeps its old write time but is created now); deletes cannot be told.
    /// </summary>
    private async Task CatchUpAsync(DateTime? watchedUntil, Dictionary<string, long>? before)
    {
        try
        {
            // File times and the watermark come from different clocks moments apart.
            var since = watchedUntil - TimeSpan.FromSeconds(2);
            var files = ListFiles();
            var found = new List<(string Path, DateTime At, string? EventId)>();
            if (_event == "deleted")
            {
                if (before is not null)
                {
                    var present = files.Select(file => Relative(file.FullName)).ToHashSet(StringComparer.OrdinalIgnoreCase);
                    foreach (var (relative, ticks) in before.Where(entry => !present.Contains(entry.Key)))
                    {
                        var path = Path.Combine(_folder, relative);
                        found.Add((path, new DateTime(ticks, DateTimeKind.Utc), DeleteEventId(path, ticks)));
                    }
                }
            }
            else
            {
                foreach (var file in files)
                {
                    var known = before is not null && before.TryGetValue(Relative(file.FullName), out var ticks) ? ticks : (long?)null;
                    var created = Max(file.CreationTimeUtc, file.LastWriteTimeUtc);
                    var happened = _event == "changed"
                        ? before is not null ? known != file.LastWriteTimeUtc.Ticks : file.LastWriteTimeUtc > since
                        // On the list with another write time and created since: deleted and created again.
                        : before is not null ? known is null || (known != file.LastWriteTimeUtc.Ticks && file.CreationTimeUtc > since) : created > since;
                    if (happened) found.Add((file.FullName, _event == "changed" ? file.LastWriteTimeUtc : created, null));
                }
            }
            if (found.Count > 0) _host.Logger.LogInformation("Trigger {TriggerId}: {Count} files {Event} in {Folder} while it was not watched", _trigger.Id, found.Count, _event, _folder);
            foreach (var (path, _, eventId) in found.OrderBy(file => file.At))
            {
                if (_stop.IsCancellationRequested) return;
                if (Claim(path)) await SendAsync(path, _event, eventId);
            }
        }
        catch (Exception exception)
        {
            _host.Logger.LogWarning(exception, "Trigger {TriggerId} could not look for files that arrived meanwhile in {Folder}", _trigger.Id, _folder);
        }
        finally
        {
            if (!_stop.IsCancellationRequested)
            {
                _caughtUp = true;
                SaveSnapshot();
            }
        }
    }

    private static DateTime Max(DateTime a, DateTime b) => a > b ? a : b;

    /// <summary>
    /// Null once the file can be opened and its size stays the same for half a second (the writer
    /// has finished); otherwise why it is not sent (empty when there is nothing to report, e.g. the
    /// file is gone again).
    /// </summary>
    private async Task<string?> ReadyAsync(string path)
    {
        var until = DateTime.UtcNow + _host.FileReadyTimeout;
        long size = -1;
        while (DateTime.UtcNow < until)
        {
            if (_stop.IsCancellationRequested) return string.Empty;
            try
            {
                if (!File.Exists(path)) return string.Empty;
                using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read)) { }
                var current = new FileInfo(path).Length;
                if (current == size) return null;
                size = current;
            }
            catch (IOException)
            {
                // Still being written.
            }
            catch (UnauthorizedAccessException)
            {
                return $"The agent may not read {path}; it was not sent";
            }
            await Task.Delay(500);
        }
        return $"{path} was still being written after {_host.FileReadyTimeout.TotalSeconds:0} s; it was not sent";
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
        lock (_gate)
        {
            _lookAgain?.Dispose();
            _watcher?.Dispose();
            _watcher = null;
        }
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
