using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Hosting;

namespace Task1.Agent.Execution.Tests;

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
    }
}

public sealed class AgentSettingsStoreTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("task1-settings-").FullName;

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
        services.AddTask1AgentHost(new AgentSettingsStore(Path.Combine(Path.GetTempPath(), $"task1-host-{Guid.NewGuid():N}.json")));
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

    private sealed class RecordingHighlighter : Task1.Agent.Core.Interfaces.IScreenHighlighter
    {
        public List<Task1.Agent.Core.Interfaces.ScreenArea> Shown { get; } = [];

        public int Removed { get; private set; }

        public IDisposable Show(Task1.Agent.Core.Interfaces.ScreenArea screenArea, Task1.Agent.Core.Interfaces.HighlightStyle style = Task1.Agent.Core.Interfaces.HighlightStyle.Watch)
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
        services.AddTask1AgentHost(new AgentSettingsStore(Path.Combine(Path.GetTempPath(), $"task1-host-{Guid.NewGuid():N}.json")));
        services.AddSingleton<Task1.Agent.Core.Interfaces.IScreenHighlighter>(highlighter);
        var engine = services.BuildServiceProvider().GetRequiredService<ExecutionEngine>();

        var (result, context, log) = await Dsl.RunAsync(
            [Dsl.Cmd("wait", Dsl.P("type", "screenchange"), Dsl.P("x", "10"), Dsl.P("y", "20"), Dsl.P("width", "30"), Dsl.P("height", "40"), Dsl.P("timeout", "1"), Dsl.P("output", "changed"))],
            engine: engine);

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(false, context.GetVariable("changed")); // nothing changed in that second
        Assert.Equal(new Task1.Agent.Core.Interfaces.ScreenArea(10, 20, 30, 40), Assert.Single(highlighter.Shown));
        Assert.Equal(1, highlighter.Removed);
    }
}
