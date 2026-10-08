using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Execution.Triggers;
using Task1.Agent.Hosting;
using Task1.Agent.Hosting.Triggers;

namespace Task1.Agent.Execution.Tests;

public sealed class TriggerHostTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), $"task1-trigger-{Guid.NewGuid():N}");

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
        public ConcurrentQueue<(int TriggerId, string? Message)> Problems { get; } = new();
        public bool Online { get; set; } = true;
        public int CredentialRequests;
        public string Password { get; set; } = "secret";

        public Task<TriggerFireReply?> FireAsync(int triggerId, Dictionary<string, object?> data, CancellationToken cancellationToken)
        {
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
}
