using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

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

        public List<PromptRequest> Asked { get; } = [];

        /// <summary>The answer "(cancel)" stands for a cancelled dialog.</summary>
        public Task<string?> AskAsync(PromptRequest request, CancellationToken cancellationToken)
        {
            Asked.Add(request);
            return Task.FromResult(answer == "(cancel)" ? null : answer);
        }
    }

    [Fact]
    public async Task Prompt_asks_for_a_value_and_types_it()
    {
        var prompt = new FakePrompt("12.5");
        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "units"), P("type", "list"), P("value", "[\"kg\", \"lt\"]")),
            Cmd("prompt", P("title", "Order"), P("message", "How many?"), P("type", "number"), P("default", "1"), P("output", "amount")),
            Cmd("prompt", P("message", "Unit?"), P("type", "choice"), P("options", "$units$"), P("output", "unit")),
            Cmd("prompt", P("message", "Password?"), P("type", "password"), P("output", "secret")),
            Cmd("log", P("message", "typed $secret$")),
        ], engine: CreateEngine(new PromptExecutor(prompt)));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(12.5m, context.GetVariable("amount"));
        Assert.Equal(("Order", "How many?", PromptKind.Number, "1"), (prompt.Asked[0].Title, prompt.Asked[0].Message, prompt.Asked[0].Kind, prompt.Asked[0].Default));
        Assert.Equal("Botream", prompt.Asked[1].Title);
        Assert.Equal(["kg", "lt"], prompt.Asked[1].Options);
        // A typed password is a secret: it never shows in the log.
        Assert.DoesNotContain(log.Messages(), message => message.Contains("12.5") && message.StartsWith("typed"));
    }

    [Theory]
    [InlineData("cancel", "cancelled by the user")]
    [InlineData("nooptions", "--type:choice needs --options")]
    [InlineData("badtype", "Unknown --type 'colour'")]
    [InlineData("nohost", "tray app")]
    public async Task Prompt_errors_say_what_is_wrong(string kind, string expected)
    {
        var command = kind switch
        {
            "nooptions" => Cmd("prompt", P("message", "Which?"), P("type", "choice"), P("output", "x")),
            "badtype" => Cmd("prompt", P("message", "Which?"), P("type", "colour"), P("output", "x")),
            _ => Cmd("prompt", P("message", "Name?"), P("output", "x")),
        };
        var executor = kind == "nohost" ? new PromptExecutor() : new PromptExecutor(new FakePrompt("(cancel)"));
        var (result, _, _) = await RunAsync([command], engine: CreateEngine(executor));
        Assert.Contains(expected, result.Error!.Message);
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
