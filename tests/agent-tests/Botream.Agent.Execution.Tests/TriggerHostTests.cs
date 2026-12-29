using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Execution.Triggers;
using Botream.Agent.Hosting;
using Botream.Agent.Hosting.Triggers;

namespace Botream.Agent.Execution.Tests;

public sealed class TriggerHostTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), $"botream-trigger-{Guid.NewGuid():N}");

    public TriggerHostTests() => Directory.CreateDirectory(_folder);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_folder, recursive: true);
        }
        catch (IOException)
        {
            // A watcher may still hold it for a moment.
        }
    }

    private sealed class FakeServer : ITriggerServer
    {
        public ConcurrentQueue<(int TriggerId, Dictionary<string, object?> Data)> Fired { get; } = new();
        /// <summary>Every event id sent, answered or not.</summary>
        public ConcurrentQueue<string> EventIds { get; } = new();
        public ConcurrentQueue<(int TriggerId, string? Message)> Problems { get; } = new();
        public bool Online { get; set; } = true;
        public int CredentialRequests;
        public string Password { get; set; } = "secret";

        public Task<TriggerFireReply?> FireAsync(int triggerId, string eventId, Dictionary<string, object?> data, CancellationToken cancellationToken)
        {
            EventIds.Enqueue(eventId);
            if (!Online) return Task.FromResult<TriggerFireReply?>(null);
            Fired.Enqueue((triggerId, data));
            return Task.FromResult<TriggerFireReply?>(new TriggerFireReply(true, "Started", "42", null));
        }

        public Task<CredentialSecret> MailCredentialAsync(int triggerId, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref CredentialRequests);
            return Task.FromResult(new CredentialSecret("orders@company.com", Password));
        }

        public Task ReportProblemAsync(int triggerId, string? message, CancellationToken cancellationToken)
        {
            Problems.Enqueue((triggerId, message));
            return Task.CompletedTask;
        }
    }

    private sealed class FakeHotkeys : IHotkeyRegistry
    {
        public Dictionary<string, Action> Registered { get; } = [];

        public IDisposable? Register(Hotkey hotkey, Action pressed, out string? error)
        {
            if (hotkey.Text == "Ctrl+Alt+Delete")
            {
                error = "another program already uses it";
                return null;
            }
            error = null;
            Registered[hotkey.Text] = pressed;
            return new Release(() => Registered.Remove(hotkey.Text));
        }

        private sealed class Release(Action release) : IDisposable
        {
            public void Dispose() => release();
        }
    }

    private static WatchedTrigger Trigger(int id, string type, object config) =>
        new(id, type, $"Trigger {id}", JsonSerializer.SerializeToElement(config));

    private static TriggerHost Host(FakeServer server, IHotkeyRegistry? hotkeys = null, MailCheck? mail = null) =>
        new(server, new AgentActivityLog(), NullLogger<TriggerHost>.Instance, hotkeys, mail) { FileReadyTimeout = TimeSpan.FromSeconds(10) };

    private static async Task WaitUntilAsync(Func<bool> condition, int seconds = 10)
    {
        var until = DateTime.UtcNow.AddSeconds(seconds);
        while (!condition())
        {
            if (DateTime.UtcNow > until) throw new TimeoutException("The condition never became true");
            await Task.Delay(25);
        }
    }

    [Theory]
    [InlineData("Ctrl+Shift+F9", HotkeyParser.Control | HotkeyParser.Shift, 0x78u)]
    [InlineData("alt + a", HotkeyParser.Alt, 0x41u)]
    [InlineData("Win+Numpad5", HotkeyParser.Windows, 0x65u)]
    [InlineData("F12", 0u, 0x7Bu)]
    [InlineData("Control+PageDown", HotkeyParser.Control, 0x22u)]
    public void Reads_key_combinations(string text, uint modifiers, uint key)
    {
        var hotkey = HotkeyParser.Parse(text, out var error);
        Assert.Null(error);
        Assert.Equal(modifiers, hotkey!.Modifiers);
        Assert.Equal(key, hotkey.VirtualKey);
        Assert.Null(HotkeyParser.Parse("Hyper+A", out error));
        Assert.Contains("Unknown modifier", error);
        Assert.Null(HotkeyParser.Parse("Ctrl+F99", out error));
    }

    [Fact]
    public async Task A_folder_trigger_sends_new_files_once_they_are_complete()
    {
        var server = new FakeServer();
        using var host = Host(server);
        host.Apply([Trigger(1, "file", new { folder = _folder, filter = "*.pdf", subfolders = false, @event = "created" })]);
        Assert.Equal([1], host.Watched);

        await File.WriteAllTextAsync(Path.Combine(_folder, "notes.txt"), "not a pdf");
        // Written under another name, then renamed into the filter (how many programs save).
        var temp = Path.Combine(_folder, "invoice.tmp");
        await File.WriteAllTextAsync(temp, "%PDF-1.4");
        File.Move(temp, Path.Combine(_folder, "invoice.pdf"));
        await File.WriteAllTextAsync(Path.Combine(_folder, "second.pdf"), "%PDF-1.4 second");

        await WaitUntilAsync(() => server.Fired.Count >= 2);
        await Task.Delay(300);
        var names = server.Fired.Select(fired => fired.Data["Name"]).OrderBy(name => name).ToList();
        Assert.Equal(["invoice.pdf", "second.pdf"], names);
        var invoice = server.Fired.Single(fired => (string?)fired.Data["Name"] == "invoice.pdf").Data;
        Assert.Equal(Path.Combine(_folder, "invoice.pdf"), invoice["Path"]);
        Assert.Equal(".pdf", invoice["Extension"]);
        Assert.Equal(8m, invoice["Size"]);
        Assert.Equal("created", invoice["Event"]);

        // Removed from the agent: no more events.
        host.Apply([]);
        Assert.Empty(host.Watched);
        await File.WriteAllTextAsync(Path.Combine(_folder, "late.pdf"), "x");
        await Task.Delay(500);
        Assert.Equal(2, server.Fired.Count);
    }

    [Fact]
    public async Task Renaming_a_file_out_of_the_filter_does_not_fire()
    {
        var server = new FakeServer();
        using var host = Host(server);
        host.Apply([Trigger(10, "file", new { folder = _folder, filter = "*.pdf" })]);

        var pdf = Path.Combine(_folder, "a.pdf");
        await File.WriteAllTextAsync(pdf, "%PDF-1.4");
        await WaitUntilAsync(() => server.Fired.Count == 1);
        await Task.Delay(2500); // past the window in which further events of the same file are ignored
        // Marking a processed file by renaming it (Windows reports it because the old name matched).
        File.Move(pdf, Path.Combine(_folder, "a.pdf.done"));
        await Task.Delay(1500);
        Assert.Equal("a.pdf", Assert.Single(server.Fired).Data["Name"]);
    }

    [Fact]
    public async Task A_changed_trigger_fires_once_for_a_long_write()
    {
        var server = new FakeServer();
        var path = Path.Combine(_folder, "report.csv");
        await File.WriteAllTextAsync(path, "start\n");
        using var host = Host(server);
        host.Apply([Trigger(11, "file", new { folder = _folder, @event = "changed" })]);

        // Written in steps for about three seconds: Windows reports a change at every step.
        await using (var writer = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.Read))
        {
            for (var i = 0; i < 15; i++)
            {
                await writer.WriteAsync("line\n"u8.ToArray());
                await writer.FlushAsync();
                await Task.Delay(200);
            }
        }
        await WaitUntilAsync(() => server.Fired.Count >= 1);
        await Task.Delay(1500);
        var fired = Assert.Single(server.Fired).Data;
        Assert.Equal(6m + 15 * 5, fired["Size"]);
    }

    [Fact]
    public async Task A_folder_that_cannot_be_watched_is_reported_and_tried_again()
    {
        var server = new FakeServer();
        var attempts = 0;
        using var host = new TriggerHost(server, new AgentActivityLog(), NullLogger<TriggerHost>.Instance)
        {
            FileReadyTimeout = TimeSpan.FromSeconds(10),
            FolderRetryInterval = TimeSpan.FromMilliseconds(200),
            CreateFolderWatcher = (folder, filter) => Interlocked.Increment(ref attempts) == 1
                ? throw new UnauthorizedAccessException("Access to the share is denied")
                : new FileSystemWatcher(folder, filter),
        };
        host.Apply([Trigger(12, "file", new { folder = _folder })]);
        Assert.Equal([12], host.Watched);
        Assert.Contains(server.Problems, problem => problem.Message is { } message && message.Contains("cannot be watched") && message.Contains("Access to the share is denied"));

        // Watching once the next attempt works; the problem is cleared.
        await WaitUntilAsync(() => server.Problems.LastOrDefault() is (12, null));
        await File.WriteAllTextAsync(Path.Combine(_folder, "late.txt"), "x");
        await WaitUntilAsync(() => server.Fired.Count == 1);
    }

    [Fact]
    public async Task A_missing_folder_is_reported_and_events_wait_while_the_server_is_away()
    {
        var server = new FakeServer { Online = false };
        using var host = Host(server);
        host.Apply([Trigger(2, "file", new { folder = Path.Combine(_folder, "missing") }), Trigger(3, "file", new { folder = _folder })]);
        await WaitUntilAsync(() => server.Problems.Any(problem => problem.TriggerId == 2 && problem.Message!.Contains("does not exist")));

        await File.WriteAllTextAsync(Path.Combine(_folder, "a.csv"), "1;2");
        await WaitUntilAsync(() => host.Pending == 1);
        Assert.Empty(server.Fired);

        server.Online = true;
        await host.FlushAsync();
        Assert.Equal(0, host.Pending);
        Assert.Equal("a.csv", Assert.Single(server.Fired).Data["Name"]);
        // Sent again with the id of the first attempt, so the server can tell it is the same event.
        Assert.Equal(2, server.EventIds.Count);
        Assert.Single(server.EventIds.Distinct());
    }

    [Fact]
    public async Task A_mail_trigger_sends_each_matching_mail_and_reports_mailbox_problems_once()
    {
        var server = new FakeServer();
        var inbox = new ConcurrentQueue<Dictionary<string, object?>>();
        inbox.Enqueue(new Dictionary<string, object?> { ["Id"] = 7m, ["Subject"] = "Order 17" });
        inbox.Enqueue(new Dictionary<string, object?> { ["Id"] = 8m, ["Subject"] = "Order 18" });
        MailTriggerSettings? seen = null;
        var checks = 0;
        MailCheck check = async (settings, secret, handle, cancellationToken) =>
        {
            Interlocked.Increment(ref checks);
            seen = settings;
            if (secret.Password != "secret") throw new InvalidOperationException("The mail server did not accept the sign-in");
            var handled = 0;
            while (inbox.TryDequeue(out var message))
            {
                if (!await handle(message)) break;
                handled++;
            }
            return handled;
        };
        using var host = Host(server, mail: check);
        host.Apply([Trigger(4, "mail", new { server = "imap.company.com", port = 993, security = "ssl", authType = "password", vault = "Mail", credential = "Orders", folder = "INBOX", subjectContains = "Order", intervalSeconds = 15 })]);

        await WaitUntilAsync(() => server.Fired.Count == 2);
        Assert.Equal(["Order 17", "Order 18"], server.Fired.Select(fired => fired.Data["Subject"]));
        Assert.Equal(new MailTriggerSettings("imap.company.com", 993, "ssl", "password", null, null, "INBOX", null, "Order"), seen);
        Assert.Equal(1, server.CredentialRequests);
        Assert.Empty(server.Problems);
    }

    [Fact]
    public async Task A_hotkey_trigger_fires_when_pressed_and_says_why_it_cannot_listen()
    {
        var server = new FakeServer();
        var hotkeys = new FakeHotkeys();
        using var host = Host(server, hotkeys);
        host.Apply([Trigger(5, "hotkey", new { keys = "Ctrl+Shift+F9" }), Trigger(6, "hotkey", new { keys = "Ctrl+Alt+Delete" })]);

        hotkeys.Registered["Ctrl+Shift+F9"]();
        await WaitUntilAsync(() => server.Fired.Count == 1);
        var data = Assert.Single(server.Fired).Data;
        Assert.Equal("Ctrl+Shift+F9", data["Keys"]);
        Assert.Equal(Environment.MachineName, data["Machine"]);
        Assert.Contains(server.Problems, problem => problem.TriggerId == 6 && problem.Message!.Contains("another program already uses it"));

        host.Apply([]);
        Assert.Empty(hotkeys.Registered);

        // Without the tray app there is nothing to listen with.
        var plain = new FakeServer();
        using var console = Host(plain);
        console.Apply([Trigger(7, "hotkey", new { keys = "Ctrl+F1" })]);
        Assert.Contains(plain.Problems, problem => problem.Message!.Contains("need the Botream Agent tray app"));
    }

    [Fact]
    public void Reads_the_servers_trigger_list()
    {
        var payload = JsonSerializer.SerializeToElement(new { triggers = new object[] { new { id = 9, type = "file", name = "Invoices", config = new { folder = @"C:\In" } } } });
        var trigger = Assert.Single(TriggerHost.Parse(payload));
        Assert.Equal((9, "file", "Invoices", @"C:\In"), (trigger.Id, trigger.Type, trigger.Name, trigger.Text("folder")));
    }

    private TriggerHost StatefulHost(FakeServer server, string state) =>
        new(server, new AgentActivityLog(), NullLogger<TriggerHost>.Instance) { FileReadyTimeout = TimeSpan.FromSeconds(10), StateFolder = state };

    [Fact]
    public async Task Files_that_arrive_while_the_agent_is_stopped_are_sent_when_it_watches_again()
    {
        var state = Path.Combine(_folder, "state");
        var watched = Path.Combine(_folder, "in");
        Directory.CreateDirectory(watched);
        var trigger = Trigger(20, "file", new { folder = watched, filter = "*.pdf" });
        var server = new FakeServer();
        using (var first = StatefulHost(server, state)) first.Apply([trigger]);

        // The agent is not running: a file arrives, one that does not match, and an old one copied in.
        await Task.Delay(2100);
        await File.WriteAllTextAsync(Path.Combine(watched, "missed.pdf"), "%PDF");
        await File.WriteAllTextAsync(Path.Combine(watched, "missed.txt"), "no");
        var copied = Path.Combine(watched, "copied.pdf");
        await File.WriteAllTextAsync(copied, "%PDF old");
        File.SetLastWriteTimeUtc(copied, DateTime.UtcNow.AddDays(-3));

        using var second = StatefulHost(server, state);
        second.Apply([trigger]);
        await WaitUntilAsync(() => server.Fired.Count == 2);
        Assert.Equal(["copied.pdf", "missed.pdf"], server.Fired.Select(fired => (string)fired.Data["Name"]!).Order());
        await Task.Delay(500);
        Assert.Equal(2, server.Fired.Count);
    }

    [Fact]
    public async Task A_file_moved_in_while_the_agent_is_stopped_is_sent_although_its_times_are_old()
    {
        var state = Path.Combine(_folder, "state");
        var watched = Path.Combine(_folder, "in");
        var elsewhere = Path.Combine(_folder, "elsewhere");
        Directory.CreateDirectory(watched);
        Directory.CreateDirectory(elsewhere);
        await File.WriteAllTextAsync(Path.Combine(watched, "known.pdf"), "%PDF");
        var trigger = Trigger(23, "file", new { folder = watched, filter = "*.pdf" });
        var server = new FakeServer();
        using (var first = StatefulHost(server, state)) first.Apply([trigger]);

        // Moving within a drive keeps the creation and write times: older than the agent's stop.
        var source = Path.Combine(elsewhere, "moved.pdf");
        await File.WriteAllTextAsync(source, "%PDF");
        File.SetCreationTimeUtc(source, DateTime.UtcNow.AddDays(-5));
        File.SetLastWriteTimeUtc(source, DateTime.UtcNow.AddDays(-5));
        File.Move(source, Path.Combine(watched, "moved.pdf"));

        using var second = StatefulHost(server, state);
        second.Apply([trigger]);
        await WaitUntilAsync(() => server.Fired.Count == 1);
        await Task.Delay(500);
        Assert.Equal("moved.pdf", Assert.Single(server.Fired).Data["Name"]);
    }

    [Fact]
    public async Task A_file_deleted_while_the_agent_is_stopped_fires_a_deleted_trigger()
    {
        var state = Path.Combine(_folder, "state");
        var watched = Path.Combine(_folder, "in");
        Directory.CreateDirectory(watched);
        await File.WriteAllTextAsync(Path.Combine(watched, "gone.csv"), "1");
        await File.WriteAllTextAsync(Path.Combine(watched, "stays.csv"), "2");
        var trigger = Trigger(24, "file", new { folder = watched, @event = "deleted" });
        var server = new FakeServer();
        using (var first = StatefulHost(server, state)) first.Apply([trigger]);

        File.Delete(Path.Combine(watched, "gone.csv"));
        using (var second = StatefulHost(server, state))
        {
            second.Apply([trigger]);
            await WaitUntilAsync(() => server.Fired.Count == 1);
            var fired = Assert.Single(server.Fired).Data;
            Assert.Equal(("gone.csv", "deleted", null), ((string)fired["Name"]!, (string)fired["Event"]!, fired["Size"]));
        }

        // The deletion is not reported again at the next start.
        using var third = StatefulHost(server, state);
        third.Apply([trigger]);
        await Task.Delay(1000);
        Assert.Single(server.Fired);
    }

    [Fact]
    public async Task A_file_changed_while_the_agent_is_stopped_fires_a_changed_trigger()
    {
        var state = Path.Combine(_folder, "state");
        var watched = Path.Combine(_folder, "in");
        Directory.CreateDirectory(watched);
        var changed = Path.Combine(watched, "prices.xlsx");
        await File.WriteAllTextAsync(changed, "v1");
        File.SetLastWriteTimeUtc(changed, DateTime.UtcNow.AddDays(-2));
        await File.WriteAllTextAsync(Path.Combine(watched, "same.xlsx"), "v1");
        var trigger = Trigger(25, "file", new { folder = watched, @event = "changed" });
        var server = new FakeServer();
        using (var first = StatefulHost(server, state)) first.Apply([trigger]);
        Assert.Empty(server.Fired);

        // Saved again with an older time than the agent's stop (e.g. restored from a backup): still a change.
        await File.WriteAllTextAsync(changed, "v2");
        File.SetLastWriteTimeUtc(changed, DateTime.UtcNow.AddDays(-1));
        using var second = StatefulHost(server, state);
        second.Apply([trigger]);
        await WaitUntilAsync(() => server.Fired.Count == 1);
        await Task.Delay(500);
        Assert.Equal("prices.xlsx", Assert.Single(server.Fired).Data["Name"]);
    }

    [Fact]
    public async Task A_folder_trigger_watched_for_the_first_time_or_with_new_settings_sends_no_old_files()
    {
        var state = Path.Combine(_folder, "state");
        var watched = Path.Combine(_folder, "in");
        Directory.CreateDirectory(watched);
        await File.WriteAllTextAsync(Path.Combine(watched, "before.pdf"), "%PDF");
        var server = new FakeServer();
        using (var first = StatefulHost(server, state)) first.Apply([Trigger(21, "file", new { folder = watched, filter = "*.pdf" })]);

        await Task.Delay(2100);
        await File.WriteAllTextAsync(Path.Combine(watched, "meanwhile.pdf"), "%PDF");
        // Other settings: the trigger starts afresh, as it did the first time.
        using var second = StatefulHost(server, state);
        second.Apply([Trigger(21, "file", new { folder = watched, filter = "*.*" })]);
        await Task.Delay(1500);
        Assert.Empty(server.Fired);
    }

    [Fact]
    public async Task Events_waiting_for_the_server_survive_a_restart_of_the_agent()
    {
        var state = Path.Combine(_folder, "state");
        var watched = Path.Combine(_folder, "in");
        Directory.CreateDirectory(watched);
        var trigger = Trigger(22, "file", new { folder = watched });
        var offline = new FakeServer { Online = false };
        using (var first = StatefulHost(offline, state))
        {
            first.Apply([trigger]);
            await File.WriteAllTextAsync(Path.Combine(watched, "a.csv"), "1;2");
            await WaitUntilAsync(() => first.Pending == 1);
        }

        var server = new FakeServer();
        using var second = StatefulHost(server, state);
        Assert.Equal(0, second.Pending);
        // Sent once the server said the trigger still exists, with the id of the first attempt.
        second.Apply([trigger]);
        await second.FlushAsync();
        var fired = Assert.Single(server.Fired);
        Assert.Equal("a.csv", fired.Data["Name"]);
        Assert.Equal(offline.EventIds.Single(), server.EventIds.Single());
        Assert.Equal(0, second.Pending);
    }
}
