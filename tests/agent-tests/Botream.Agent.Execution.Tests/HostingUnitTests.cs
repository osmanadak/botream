using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

public class ReconnectPolicyTests
{
    [Theory]
    [InlineData(0, 1)]
    [InlineData(1, 1)]
    [InlineData(2, 2)]
    [InlineData(3, 4)]
    [InlineData(6, 32)]
    [InlineData(7, 60)]
    [InlineData(500, 60)]
    public void Backs_off_exponentially_up_to_a_minute(int failedAttempts, int expectedSeconds)
    {
        Assert.Equal(TimeSpan.FromSeconds(expectedSeconds), ReconnectPolicy.DelayFor(failedAttempts));
    }

    [Theory]
    [InlineData("This agent was rejected by an administrator", true)]
    [InlineData("This agent has been deactivated", true)]
    [InlineData("Invalid agent credentials", true)]
    [InlineData("Agent connections are disabled on this server (AGENT_REGISTRATION_TOKEN is not set)", true)]
    [InlineData("Another machine already uses the agent name 'Robot-1'", true)]
    [InlineData("The server at http://localhost:3000 is not reachable", false)]
    [InlineData("Connection lost (transport close)", false)]
    [InlineData(null, false)]
    public void Tells_permanent_refusals_from_network_problems(string? message, bool permanent)
    {
        Assert.Equal(permanent, ReconnectPolicy.IsPermanentRefusal(message));
    }

    [Fact]
    public void Advises_what_to_do()
    {
        Assert.Contains("registration token", ReconnectPolicy.AdviceFor("Invalid agent credentials"));
        Assert.Contains("another agent name", ReconnectPolicy.AdviceFor("Another machine already uses the agent name 'x'"));
        Assert.Contains("AGENT_REGISTRATION_TOKEN", ReconnectPolicy.AdviceFor("Agent connections are disabled on this server"));
        Assert.Contains("administrator", ReconnectPolicy.AdviceFor("This agent was rejected by an administrator"));
        // The server's AGENT_IDENTITY_MISMATCH text.
        const string mismatch = "This agent's identity does not match; reset its identity on the Agents page or reinstall the agent";
        Assert.Contains("identity", ReconnectPolicy.AdviceFor(mismatch));
        Assert.True(ReconnectPolicy.IsPermanentRefusal(mismatch));
    }
}

public sealed class MachineDataFolderTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "botream-data-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (!Directory.Exists(_folder)) return;
        // Files closed to SYSTEM and Administrators: their owner (this account) opens them again to delete them.
        foreach (var file in Directory.GetFiles(_folder))
        {
            var open = new System.Security.AccessControl.FileSecurity();
            open.SetAccessRuleProtection(isProtected: false, preserveInheritance: false);
            using var me = System.Security.Principal.WindowsIdentity.GetCurrent();
            open.AddAccessRule(new System.Security.AccessControl.FileSystemAccessRule(me.User!, System.Security.AccessControl.FileSystemRights.FullControl, System.Security.AccessControl.AccessControlType.Allow));
            new FileInfo(file).SetAccessControl(open);
        }
        Directory.Delete(_folder, true);
    }

    [Fact]
    public void Users_may_read_but_not_create_files_and_cannot_open_the_identity_files()
    {
        Directory.CreateDirectory(_folder);
        // What agent 0.1.9 left: a secret file the signed-in user could read and write.
        var secret = Path.Combine(_folder, MachineDataFolder.AgentSecretFileName);
        File.WriteAllText(secret, "kept");
        var notes = MachineDataFolder.Secure(_folder);
        using var identity = System.Security.Principal.WindowsIdentity.GetCurrent();
        var elevated = new System.Security.Principal.WindowsPrincipal(identity).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
        // Not elevated (a developer's test run), this account itself may only read the folder now.
        if (elevated) Assert.Empty(notes);

        var security = new DirectoryInfo(_folder).GetAccessControl();
        Assert.True(security.AreAccessRulesProtected);
        var users = new System.Security.Principal.SecurityIdentifier(System.Security.Principal.WellKnownSidType.BuiltinUsersSid, null);
        var userRights = security.GetAccessRules(true, true, typeof(System.Security.Principal.SecurityIdentifier))
            .Cast<System.Security.AccessControl.FileSystemAccessRule>()
            .Where(rule => rule.IdentityReference == users)
            .Aggregate((System.Security.AccessControl.FileSystemRights)0, (all, rule) => all | rule.FileSystemRights);
        Assert.Equal(0, (int)(userRights & (System.Security.AccessControl.FileSystemRights.CreateFiles | System.Security.AccessControl.FileSystemRights.CreateDirectories | System.Security.AccessControl.FileSystemRights.Delete)));
        Assert.True(userRights.HasFlag(System.Security.AccessControl.FileSystemRights.ReadData));
        if (!elevated) return;

        // Kept for the service to move into the identity file, but closed to everyone else.
        Assert.Equal("kept", File.ReadAllText(secret));
        var fileSecurity = new FileInfo(secret).GetAccessControl();
        Assert.True(fileSecurity.AreAccessRulesProtected);
        var allowed = fileSecurity.GetAccessRules(true, true, typeof(System.Security.Principal.SecurityIdentifier))
            .Cast<System.Security.AccessControl.FileSystemAccessRule>()
            .Select(rule => (System.Security.Principal.SecurityIdentifier)rule.IdentityReference)
            .ToHashSet();
        Assert.Equal(
            new HashSet<System.Security.Principal.SecurityIdentifier>
            {
                new(System.Security.Principal.WellKnownSidType.LocalSystemSid, null),
                new(System.Security.Principal.WellKnownSidType.BuiltinAdministratorsSid, null),
            },
            allowed);
        Assert.Empty(MachineDataFolder.Secure(_folder));
    }

    [Fact]
    public void Files_of_this_account_count_as_written_by_an_administrator_only_when_it_is_one()
    {
        var file = Path.Combine(Path.GetTempPath(), $"botream-owner-{Guid.NewGuid():N}.txt");
        File.WriteAllText(file, "x");
        try
        {
            using var identity = System.Security.Principal.WindowsIdentity.GetCurrent();
            var owner = (System.Security.Principal.SecurityIdentifier)new FileInfo(file).GetAccessControl().GetOwner(typeof(System.Security.Principal.SecurityIdentifier))!;
            var expected = owner.IsWellKnown(System.Security.Principal.WellKnownSidType.BuiltinAdministratorsSid) || LocalAdministrators.Contains(owner);
            Assert.Equal(expected, MachineDataFolder.IsTrustedOwner(file));
        }
        finally
        {
            File.Delete(file);
        }
    }
}

public sealed class AgentSettingsStoreTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-settings-").FullName;

    public void Dispose() => Directory.Delete(_folder, true);

    [Fact]
    public void Round_trips_settings_and_keeps_the_token_encrypted()
    {
        var path = Path.Combine(_folder, "nested", "agent.json");
        var store = new AgentSettingsStore(path);
        var settings = store.Load(); // creates the machine key on first load
        Assert.Equal(48, settings.MachineKey.Length);
        Assert.False(settings.IsComplete);

        settings.ServerUrl = " https://rpa.company.com ";
        settings.AgentName = " Robot-7 ";
        settings.RegistrationToken = "secret-token-value";
        settings.StartWithWindows = false;
        store.Save(settings);

        Assert.DoesNotContain("secret-token-value", File.ReadAllText(path));
        var loaded = new AgentSettingsStore(path).Load();
        Assert.Equal("https://rpa.company.com", loaded.ServerUrl);
        Assert.Equal("Robot-7", loaded.AgentName);
        Assert.Equal("secret-token-value", loaded.RegistrationToken);
        Assert.Equal(settings.MachineKey, loaded.MachineKey);
        Assert.False(loaded.StartWithWindows);
        Assert.True(loaded.IsComplete);
    }

    [Fact]
    public void Keeps_the_agent_secret_encrypted_beside_the_settings_and_drops_it_for_another_server()
    {
        var path = Path.Combine(_folder, "agent.json");
        var store = new AgentSettingsStore(path);
        var settings = store.Load();
        settings.ServerUrl = "https://rpa.company.com";
        store.Save(settings);
        Assert.True(settings.AllowHttpUpdates);

        store.SaveSecret("issued-by-the-server");
        Assert.DoesNotContain("issued-by-the-server", File.ReadAllText(store.SecretPath));
        Assert.Equal("issued-by-the-server", new AgentSettingsStore(path).Load().AgentSecret);

        // Same server: kept; another server never issued it.
        var loaded = store.Load();
        Assert.True(loaded.IsComplete);
        loaded.AllowHttpUpdates = false;
        store.Save(loaded);
        Assert.Equal("issued-by-the-server", store.Load().AgentSecret);
        Assert.False(store.Load().AllowHttpUpdates);
        loaded.ServerUrl = "https://other.company.com";
        store.Save(loaded);
        Assert.Equal(string.Empty, store.Load().AgentSecret);
    }

    [Fact]
    public void The_handshake_sends_the_agent_secret_only_when_there_is_one()
    {
        var settings = new AgentSettings { ServerUrl = "https://server", AgentName = "A", RegistrationToken = "t", MachineKey = "K" };
        var auth = AgentConnection.HandshakeAuth(settings, canExplore: false);
        Assert.False(auth.ContainsKey("agentSecret"));
        Assert.Equal("t", auth["token"]);
        Assert.Contains(AgentCapabilities.AgentSecret, (string[])auth["capabilities"]!);

        settings.AgentSecret = "s3cret";
        Assert.Equal("s3cret", AgentConnection.HandshakeAuth(settings, canExplore: false)["agentSecret"]);

        // Once it has its secret the agent dropped the token: it is left out, not sent empty.
        settings.RegistrationToken = string.Empty;
        Assert.False(AgentConnection.HandshakeAuth(settings, canExplore: false).ContainsKey("token"));
        Assert.True(settings.IsComplete);
    }

    [Fact]
    public void Storing_the_secret_drops_the_registration_token()
    {
        var path = Path.Combine(_folder, "agent.json");
        var store = new AgentSettingsStore(path);
        var settings = store.Load();
        settings.ServerUrl = "https://rpa.company.com";
        settings.RegistrationToken = "shared-token";
        store.Save(settings);

        store.SaveSecret("issued-by-the-server");
        var loaded = store.Load();
        Assert.Equal(string.Empty, loaded.RegistrationToken);
        Assert.Equal("issued-by-the-server", loaded.AgentSecret);
        Assert.Equal(settings.MachineKey, loaded.MachineKey);
    }

    [Fact]
    public void An_installed_agent_keeps_its_identity_in_the_protected_file_and_moves_what_older_versions_left_readable()
    {
        // agent.json and agent-secret.dat as agent 0.1.9 wrote them (machine DPAPI, readable by Users).
        var path = Path.Combine(_folder, "agent.json");
        var legacy = new AgentSettingsStore(path, System.Security.Cryptography.DataProtectionScope.LocalMachine);
        var old = legacy.Load();
        old.ServerUrl = "https://rpa.company.com";
        old.RegistrationToken = "shared-token";
        legacy.Save(old);
        legacy.SaveSecret("old-secret");
        File.WriteAllText(path, File.ReadAllText(path).Replace("\"AllowHttpUpdates\"", $"\"ProtectedToken\": \"{Protect("shared-token")}\", \"AllowHttpUpdates\""));
        // Machine settings are used only when an administrator wrote them (this account may not be one).
        if (!MachineDataFolder.IsTrustedOwner(path)) return;

        var identity = new ProtectedIdentityFile(Path.Combine(_folder, ProtectedIdentityFile.FileName));
        var store = new AgentSettingsStore(path, System.Security.Cryptography.DataProtectionScope.LocalMachine, identity);
        var loaded = store.Load();
        Assert.Equal(old.MachineKey, loaded.MachineKey);
        Assert.Equal("old-secret", loaded.AgentSecret);
        Assert.True(loaded.IsComplete);

        // Moved: nothing of the identity is left where Users can read it.
        var json = File.ReadAllText(path);
        Assert.DoesNotContain("MachineKey", json);
        Assert.DoesNotContain("ProtectedToken", json);
        Assert.False(File.Exists(store.SecretPath));
        Assert.Equal(new AgentIdentity(old.MachineKey, "shared-token", "old-secret"), identity.Load());
        Assert.True(new FileInfo(identity.FilePath).GetAccessControl().AreAccessRulesProtected);

        // The secret replaces the token; a later save without a token keeps the secret.
        store.SaveSecret("new-secret");
        Assert.Equal(new AgentIdentity(old.MachineKey, string.Empty, "new-secret"), identity.Load());
        var again = store.Load();
        again.AgentName = "Robot-9";
        store.Save(again);
        Assert.Equal("new-secret", store.Load().AgentSecret);
        Assert.Equal("Robot-9", store.Load().AgentName);

        // An identity that cannot be read (the service is not running) is reported, not invented.
        var unreachable = new AgentSettingsStore(path, System.Security.Cryptography.DataProtectionScope.LocalMachine, new UnreachableIdentity());
        var offline = unreachable.Load();
        Assert.False(offline.IsComplete);
        Assert.Contains("service", offline.IdentityError);
    }

    private static string Protect(string token) => Convert.ToBase64String(System.Security.Cryptography.ProtectedData.Protect(
        System.Text.Encoding.UTF8.GetBytes(token), System.Text.Encoding.UTF8.GetBytes("Task1.Agent.RegistrationToken"), System.Security.Cryptography.DataProtectionScope.LocalMachine));

    private sealed class UnreachableIdentity : IAgentIdentityStore
    {
        public AgentIdentity Load() => throw new IOException("The Botream Agent service is not running");

        public void StoreSecret(string secret) => throw new IOException("The Botream Agent service is not running");
    }

    [Fact]
    public void A_token_from_another_account_has_to_be_entered_again()
    {
        var path = Path.Combine(_folder, "agent.json");
        File.WriteAllText(path, """{ "ServerUrl": "http://server:3000", "AgentName": "A", "MachineKey": "KEY", "ProtectedToken": "bm90LWRwYXBp" }""");
        var loaded = new AgentSettingsStore(path).Load();
        Assert.Equal(string.Empty, loaded.RegistrationToken);
        Assert.Equal("KEY", loaded.MachineKey);
    }

    [Theory]
    [InlineData("ftp://server", "A", "t", false)]
    [InlineData("not a url", "A", "t", false)]
    [InlineData("http://server:3000", " ", "t", false)]
    [InlineData("http://server:3000", "A", "", false)]
    [InlineData("https://server", "A", "t", true)]
    public void Knows_when_settings_are_complete(string url, string name, string token, bool complete)
    {
        var settings = new AgentSettings { ServerUrl = url, AgentName = name, RegistrationToken = token };
        Assert.Equal(complete, settings.IsComplete);
        var copy = settings.Clone();
        copy.AgentName = "changed";
        Assert.Equal(name, settings.AgentName);
    }
}

public class JsonValuesTests
{
    [Fact]
    public void Converts_wire_json_to_dsl_values_and_back()
    {
        var json = JsonDocument.Parse("""{ "Name": "ACME", "Total": 12.5, "Paid": false, "Tags": ["a", 1], "Address": { "City": "Izmir" }, "Note": null }""").RootElement;
        var record = JsonValues.RecordFromJson(json);
        Assert.Equal("ACME", record["name"]);
        Assert.Equal(12.5m, record["Total"]);
        Assert.Equal(false, record["Paid"]);
        Assert.Equal(new List<object?> { "a", 1m }, record["Tags"]);
        Assert.Equal("Izmir", ((Dictionary<string, object?>)record["Address"]!)["city"]);
        Assert.Null(record["Note"]);
        Assert.Empty(JsonValues.RecordFromJson(JsonDocument.Parse("[1]").RootElement));

        var back = JsonSerializer.Serialize(JsonValues.ToJson(new Dictionary<string, object?>
        {
            ["When"] = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Unspecified),
            ["List"] = new List<object?> { 1m, "x" },
            ["Handle"] = new object(),
        }));
        Assert.Equal("""{"When":"2026-01-02T03:04:05.0000000","List":[1,"x"],"Handle":"System.Object"}""", back);
    }
}

public class ExecutionHostStopReasonTests
{
    private sealed class Channel : IAgentChannel
    {
        public TaskCompletionSource Completed { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<bool> EmitAsync(string eventName, object payload, CancellationToken cancellationToken)
        {
            if (eventName == AgentEvents.Complete) Completed.TrySetResult();
            return Task.FromResult(true);
        }
    }

    [Fact]
    public async Task A_run_stopped_by_the_agent_says_why()
    {
        var services = new ServiceCollection().AddLogging();
        services.AddBotreamAgentHost(new AgentSettingsStore(Path.Combine(Path.GetTempPath(), $"botream-host-{Guid.NewGuid():N}.json")));
        var host = new ExecutionHost(services.BuildServiceProvider().GetRequiredService<ExecutionEngine>(), new AgentActivityLog(), NullLogger<ExecutionHost>.Instance);
        var channel = new Channel();
        var payload = JsonSerializer.SerializeToElement(new
        {
            executionId = "44",
            taskName = "Long",
            commands = new[] { new { id = "d", type = "delay", @params = new { seconds = "30" }, line = 1 } },
            inputs = new { },
            tasks = Array.Empty<object>(),
        });

        Assert.True(host.TryStart(payload, channel));
        await host.CancelAllAsync("the connection to the server was lost");
        await channel.Completed.Task.WaitAsync(TimeSpan.FromSeconds(10));

        var finished = Assert.Single(host.Recent);
        Assert.Equal(ExecutionStatus.Cancelled, finished.Status);
        Assert.Equal("Stopped because the connection to the server was lost", finished.Error);
        await host.CancelAllAsync("nothing runs"); // no-op when idle
    }

    private sealed class RecordingHighlighter : Botream.Agent.Core.Interfaces.IScreenHighlighter
    {
        public List<Botream.Agent.Core.Interfaces.ScreenArea> Shown { get; } = [];

        public int Removed { get; private set; }

        public IDisposable Show(Botream.Agent.Core.Interfaces.ScreenArea screenArea, Botream.Agent.Core.Interfaces.HighlightStyle style = Botream.Agent.Core.Interfaces.HighlightStyle.Watch)
        {
            Shown.Add(screenArea);
            return new Removal(() => Removed++);
        }

        private sealed class Removal(Action onDispose) : IDisposable
        {
            public void Dispose() => onDispose();
        }
    }

    /// <summary>The host's wiring: a screen highlighter registered by the tray app reaches the wait command.</summary>
    [Fact]
    public async Task Screen_change_waits_mark_the_watched_area_through_the_registered_highlighter()
    {
        var highlighter = new RecordingHighlighter();
        var services = new ServiceCollection().AddLogging();
        services.AddBotreamAgentHost(new AgentSettingsStore(Path.Combine(Path.GetTempPath(), $"botream-host-{Guid.NewGuid():N}.json")));
        services.AddSingleton<Botream.Agent.Core.Interfaces.IScreenHighlighter>(highlighter);
        var engine = services.BuildServiceProvider().GetRequiredService<ExecutionEngine>();

        var (result, context, log) = await Dsl.RunAsync(
            [Dsl.Cmd("wait", Dsl.P("type", "screenchange"), Dsl.P("x", "10"), Dsl.P("y", "20"), Dsl.P("width", "30"), Dsl.P("height", "40"), Dsl.P("timeout", "1"), Dsl.P("output", "changed"))],
            engine: engine);

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(false, context.GetVariable("changed")); // nothing changed in that second
        Assert.Equal(new Botream.Agent.Core.Interfaces.ScreenArea(10, 20, 30, 40), Assert.Single(highlighter.Shown));
        Assert.Equal(1, highlighter.Removed);
    }
}
