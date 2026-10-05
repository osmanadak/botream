using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Commands;
using Task1.Agent.Execution.Context;
using static Task1.Agent.Execution.Tests.Dsl;

namespace Task1.Agent.Execution.Tests;

/// <summary>
/// Self-healing: an element that is not found is replaced with the most similar one when it is at
/// least as similar as the threshold (settings: Self-healing); otherwise the step fails and says
/// how close the best match came.
/// </summary>
public class SelfHealingTests
{
    private sealed class CollectingHealingSink : IHealingSink
    {
        public List<HealingEntry> Entries { get; } = [];

        public void Write(HealingEntry entry) => Entries.Add(entry);
    }

    private const string SaveButton = """{"match":{"controltype":"Button","automationid":"btnSave"},"other":{"name":"Save","classname":"Button","index":"3"}}""";

    private static Dictionary<string, string> Props(params (string Name, string Value)[] values) =>
        values.ToDictionary(value => value.Name, value => value.Value, StringComparer.OrdinalIgnoreCase);

    private static DesktopCommandsTests.FakeDesktop RenamedSaveButton()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Missing.Add("btnSave");
        desktop.Candidates.Add(new ElementCandidate("(//Button)[1]", Props(("controltype", "Button"), ("automationid", "btnCancel"), ("name", "Cancel"), ("classname", "Button"))));
        desktop.Candidates.Add(new ElementCandidate("(//Button)[2]", Props(("controltype", "Button"), ("automationid", "btnSave2"), ("name", "Save"), ("classname", "Button"))));
        return desktop;
    }

    private static async Task<(ExecutionResult Result, CollectingSink Log, CollectingHealingSink Healed)> Run(DesktopCommandsTests.FakeDesktop desktop, HealingOptions healing, string? properties = SaveButton)
    {
        var parameters = new List<(string, string)> { P("action", "click"), P("window", "Invoices*"), P("by", "automationid"), P("target", "btnSave") };
        if (properties is not null) parameters.Add(P("properties", properties));
        var log = new CollectingSink();
        var healed = new CollectingHealingSink();
        var context = new TaskExecutionContext(log) { Healing = healing, HealingSink = healed };
        var result = await CreateEngine(new DesktopExecutor(desktop)).RunAsync([Cmd("desktop", [.. parameters])], context, CancellationToken.None);
        return (result, log, healed);
    }

    [Fact]
    public async Task A_lost_element_is_replaced_with_the_most_similar_one_and_reported()
    {
        var desktop = RenamedSaveButton();
        var (result, log, healed) = await Run(desktop, new HealingOptions(true, 0.9));

        Assert.Null(result.Error);
        Assert.Equal(new ElementQuery(new WindowQuery(null, "Invoices*"), ElementLocator.XPath, "(//Button)[2]"), desktop.LastElement);
        Assert.Contains("candidates Button", desktop.Calls);
        var entry = Assert.Single(healed.Entries);
        Assert.Equal(("desktop", "automationid=btnSave", "(//Button)[2]"), (entry.Kind, entry.Original, entry.Healed));
        Assert.InRange(entry.Score, 0.9, 1);
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Not found: element with automationid 'btnSave'. Self-healed: used Button \"Save\" instead"));
    }

    [Fact]
    public async Task Below_the_threshold_the_step_fails_with_the_best_score()
    {
        var (result, _, healed) = await Run(RenamedSaveButton(), new HealingOptions(true, 0.99));

        Assert.NotNull(result.Error);
        Assert.Contains("No element with AutomationId 'btnSave'", result.Error!.Message);
        Assert.Contains("Self-healing: the most similar element, Button \"Save\", is 94 % similar; 99 % is needed", result.Error.Message);
        Assert.Empty(healed.Entries);
    }

    [Fact]
    public async Task Healing_needs_the_setting_and_captured_properties()
    {
        var off = RenamedSaveButton();
        var (disabled, _, _) = await Run(off, new HealingOptions(false, 0.9));
        Assert.Contains("No element with AutomationId 'btnSave'", disabled.Error!.Message);
        Assert.DoesNotContain(off.Calls, call => call.StartsWith("candidates"));

        var (typedByHand, _, _) = await Run(RenamedSaveButton(), new HealingOptions(true, 0.9), properties: null);
        Assert.DoesNotContain("Self-healing", typedByHand.Error!.Message);
    }

    [Fact]
    public async Task Two_equally_similar_elements_are_not_guessed_between()
    {
        var desktop = RenamedSaveButton();
        desktop.Candidates.Add(new ElementCandidate("(//Button)[3]", Props(("controltype", "Button"), ("automationid", "btnSave2"), ("name", "Save"), ("classname", "Button"))));
        var (result, _, healed) = await Run(desktop, new HealingOptions(true, 0.9));

        Assert.Contains("several elements are 94 % similar", result.Error!.Message);
        Assert.Empty(healed.Entries);
    }

    [Fact]
    public void Similarity_weighs_identifying_properties_and_requires_the_same_tag()
    {
        var captured = ElementSimilarity.ParseCaptured("""{"match":{"tag":"button","id":"submit"},"other":{"text":"Send order","class":"btn btn-primary","path":"/html/body/button[2]"}}""");

        Assert.Equal(1, ElementSimilarity.Score("web", captured, Props(("tag", "button"), ("id", "submit"), ("text", "Send order"), ("class", "btn btn-primary"))));
        Assert.Equal(0, ElementSimilarity.Score("web", captured, Props(("tag", "a"), ("id", "submit"), ("text", "Send order"), ("class", "btn btn-primary"))));
        // A new id costs more than a new class.
        var newId = ElementSimilarity.Score("web", captured, Props(("tag", "button"), ("id", "send"), ("text", "Send order"), ("class", "btn btn-primary")));
        var newClass = ElementSimilarity.Score("web", captured, Props(("tag", "button"), ("id", "submit"), ("text", "Send order"), ("class", "button primary")));
        Assert.True(newClass > newId, $"{newClass} > {newId}");
        Assert.Equal(1, ElementSimilarity.Similarity("text", "Order *", "Order 1234"));
        Assert.Empty(ElementSimilarity.ParseCaptured("not json"));
    }

    [Fact]
    public void Percentages_are_rounded_down()
    {
        Assert.Equal("89 %", ElementHealing.Percent(0.8999));
        Assert.Equal("90 %", ElementHealing.Percent(0.9));
    }
}
