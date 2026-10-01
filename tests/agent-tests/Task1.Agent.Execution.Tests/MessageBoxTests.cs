using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Commands;
using static Task1.Agent.Execution.Tests.Dsl;

namespace Task1.Agent.Execution.Tests;

public sealed class MessageBoxTests
{
    private sealed class FakePrompt(string answer) : IUserPrompt
    {
        public List<(string Title, string Message, MessageButtons Buttons)> Shown { get; } = [];

        public TimeSpan? LastAutoClose { get; private set; }

        public Task<string> ShowMessageAsync(string title, string message, MessageButtons buttons, TimeSpan? autoClose, CancellationToken cancellationToken)
        {
            Shown.Add((title, message, buttons));
            LastAutoClose = autoClose;
            return Task.FromResult(answer);
        }
    }

    [Fact]
    public async Task Shows_the_message_and_stores_the_answer()
    {
        var prompt = new FakePrompt("no");
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "count"), P("value", "3")),
            Cmd("messagebox", P("title", "Confirm"), P("message", "Process $count$ orders?"), P("buttons", "yesno"), P("output", "answer")),
        ], engine: CreateEngine(new MessageBoxExecutor(prompt)));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(("Confirm", "Process 3 orders?", MessageButtons.YesNo), Assert.Single(prompt.Shown));
        Assert.Equal("no", context.GetVariable("answer"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("  ")]
    public async Task Missing_or_empty_title_shows_Message_Box(string? title)
    {
        var prompt = new FakePrompt("ok");
        var parameters = title is null ? new[] { P("message", "Hi") } : [P("title", title), P("message", "Hi")];
        await RunAsync([Cmd("messagebox", parameters)], engine: CreateEngine(new MessageBoxExecutor(prompt)));
        Assert.Equal("Message Box", prompt.Shown[0].Title);
        Assert.Equal(MessageButtons.Ok, prompt.Shown[0].Buttons);
    }

    [Fact]
    public async Task Passes_autoclose_seconds_and_rejects_non_positive_values()
    {
        var prompt = new FakePrompt("timeout");
        var (result, context, _) = await RunAsync(
            [Cmd("messagebox", P("message", "Hi"), P("autoclose", "7"), P("output", "answer"))],
            engine: CreateEngine(new MessageBoxExecutor(prompt)));
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(TimeSpan.FromSeconds(7), prompt.LastAutoClose);
        Assert.Equal("timeout", context.GetVariable("answer"));

        var (invalid, _, _) = await RunAsync([Cmd("messagebox", P("message", "Hi"), P("autoclose", "0"))], engine: CreateEngine(new MessageBoxExecutor(prompt)));
        Assert.Contains("--autoclose", invalid.Error!.Message);
    }

    [Fact]
    public async Task Is_not_supported_without_a_desktop_host()
    {
        var (result, _, _) = await RunAsync([Cmd("messagebox", P("message", "Hi"))], engine: CreateEngine(new MessageBoxExecutor()));
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains("tray app", result.Error!.Message);
    }
}
