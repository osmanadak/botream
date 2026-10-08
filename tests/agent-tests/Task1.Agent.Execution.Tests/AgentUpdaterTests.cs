using Task1.Agent.Hosting;
using Task1.Agent.Updates;

namespace Task1.Agent.Execution.Tests;

public class AgentUpdaterTests
{
    private static readonly DateTimeOffset Now = new(2026, 9, 27, 12, 0, 0, TimeSpan.Zero);
    private static readonly Version Current = new(0, 1, 0);

    private static AgentUpdateInfo Offer(string version, bool autoUpdate = true) =>
        new(autoUpdate, new AgentInstaller($"Botream-Agent-{version}.msi", version, $"/downloads/Botream-Agent-{version}.msi", 100, "ab"));

    [Theory]
    [InlineData("0.1.1", UpdateDecision.Install)]
    [InlineData("0.2.0", UpdateDecision.Install)]
    [InlineData("0.1.0", UpdateDecision.None)]
    [InlineData("0.0.9", UpdateDecision.None)]
    [InlineData("not-a-version", UpdateDecision.None)]
    public void Installs_only_newer_versions(string offered, UpdateDecision expected)
    {
        Assert.Equal(expected, UpdatePolicy.Decide(Current, Offer(offered), busy: false, lastAttempt: null, Now));
    }

    [Fact]
    public void Does_nothing_when_switched_off_or_nothing_is_offered()
    {
        Assert.Equal(UpdateDecision.None, UpdatePolicy.Decide(Current, Offer("0.2.0", autoUpdate: false), false, null, Now));
        Assert.Equal(UpdateDecision.None, UpdatePolicy.Decide(Current, new AgentUpdateInfo(true, null), false, null, Now));
        Assert.Equal(UpdateDecision.None, UpdatePolicy.Decide(Current, null, false, null, Now));
    }

    [Fact]
    public void Waits_while_a_task_runs()
    {
        Assert.Equal(UpdateDecision.WaitUntilIdle, UpdatePolicy.Decide(Current, Offer("0.2.0"), busy: true, null, Now));
    }

    [Fact]
    public void Leaves_a_version_that_did_not_install_alone_for_a_while()
    {
        var attempt = (new Version(0, 2, 0, 0), Now.AddHours(-1));
        Assert.Equal(UpdateDecision.RecentlyFailed, UpdatePolicy.Decide(Current, Offer("0.2.0"), false, attempt, Now));
        Assert.Equal(UpdateDecision.Install, UpdatePolicy.Decide(Current, Offer("0.2.1"), false, attempt, Now));
        Assert.Equal(UpdateDecision.Install, UpdatePolicy.Decide(Current, Offer("0.2.0"), false, attempt, Now + UpdatePolicy.RetryFailedAfter));
    }

    [Fact]
    public void Sees_a_running_task_in_any_session_through_the_named_event()
    {
        Assert.False(ExecutionBusySignal.IsBusy());
        using (new EventWaitHandle(false, EventResetMode.ManualReset, ExecutionBusySignal.Name))
        {
            Assert.True(ExecutionBusySignal.IsBusy());
        }
        Assert.False(ExecutionBusySignal.IsBusy());
    }
}
