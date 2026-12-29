using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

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

    private sealed class CollectingHealthSink : IElementHealthSink
    {
        public List<ElementHealthEntry> Entries { get; } = [];

        public void Write(ElementHealthEntry entry) => Entries.Add(entry);
    }

    private static async Task<(ExecutionResult Result, CollectingSink Log, CollectingHealingSink Healed)> Run(
        DesktopCommandsTests.FakeDesktop desktop,
        HealingOptions healing,
        string? properties = SaveButton,
        string action = "click",
        CollectingHealthSink? health = null,
        string target = "btnSave")
    {
        var parameters = new List<(string, string)> { P("action", action), P("window", "Invoices*"), P("by", "automationid"), P("target", target) };
        if (properties is not null) parameters.Add(P("properties", properties));
        var log = new CollectingSink();
        var healed = new CollectingHealingSink();
        var context = new TaskExecutionContext(log) { Healing = healing, HealingSink = healed, ElementHealth = health };
        var result = await CreateEngine(new DesktopExecutor(desktop)).RunAsync([Cmd("desktop", [.. parameters])], context, CancellationToken.None);
        return (result, log, healed);
    }

    [Fact]
    public async Task A_lost_element_is_replaced_with_the_most_similar_one_and_reported()
    {
        var desktop = RenamedSaveButton();
        var (result, log, healed) = await Run(desktop, new HealingOptions(HealingMode.Auto, 0.9));

        Assert.Null(result.Error);
        // Without --technology (auto) the candidates come from UIA3, so the healed XPath is searched there.
        Assert.Equal(new ElementQuery(new WindowQuery(null, "Invoices*"), ElementLocator.XPath, "(//Button)[2]") { Technology = DesktopTechnology.Uia3 }, desktop.LastElement);
        Assert.Contains("candidates Button", desktop.Calls);
        Assert.Equal([DesktopTechnology.Uia3], desktop.CandidateTechnologies);
        var entry = Assert.Single(healed.Entries);
        Assert.Equal(("desktop", "automationid=btnSave", "(//Button)[2]"), (entry.Kind, entry.Original, entry.Healed));
        Assert.InRange(entry.Score, 0.9, 1);
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Not found: element with automationid 'btnSave'. Self-healed: used Button \"Save\" instead"));
    }

    [Fact]
    public async Task With_auto_the_candidates_come_from_uia2_when_uia3_has_none()
    {
        var desktop = RenamedSaveButton();
        desktop.CandidatesIn = DesktopTechnology.Uia2;
        var (result, _, _) = await Run(desktop, new HealingOptions(HealingMode.Auto, 0.9));

        Assert.Null(result.Error);
        Assert.Equal([DesktopTechnology.Uia3, DesktopTechnology.Uia2], desktop.CandidateTechnologies);
        Assert.Equal(DesktopTechnology.Uia2, desktop.LastElement!.Technology);
        Assert.Equal("(//Button)[2]", desktop.LastElement.Target);
    }

    [Fact]
    public async Task Below_the_threshold_the_step_fails_with_the_best_score()
    {
        var (result, _, healed) = await Run(RenamedSaveButton(), new HealingOptions(HealingMode.Auto, 0.99));

        Assert.NotNull(result.Error);
        Assert.Contains("No element with AutomationId 'btnSave'", result.Error!.Message);
        Assert.Contains("Self-healing: the most similar element, Button \"Save\", is 94 % similar; 99 % is needed", result.Error.Message);
        Assert.Empty(healed.Entries);
    }

    [Fact]
    public async Task Healing_needs_the_setting_and_captured_properties()
    {
        var off = RenamedSaveButton();
        var (disabled, _, _) = await Run(off, new HealingOptions(HealingMode.Off, 0.9));
        Assert.Contains("No element with AutomationId 'btnSave'", disabled.Error!.Message);
        Assert.DoesNotContain(off.Calls, call => call.StartsWith("candidates"));

        var (typedByHand, _, _) = await Run(RenamedSaveButton(), new HealingOptions(HealingMode.Auto, 0.9), properties: null);
        Assert.DoesNotContain("Self-healing", typedByHand.Error!.Message);
    }

    [Fact]
    public async Task Two_equally_similar_elements_are_not_guessed_between()
    {
        var desktop = RenamedSaveButton();
        desktop.Candidates.Add(new ElementCandidate("(//Button)[3]", Props(("controltype", "Button"), ("automationid", "btnSave2"), ("name", "Save"), ("classname", "Button"))));
        var (result, _, healed) = await Run(desktop, new HealingOptions(HealingMode.Auto, 0.9));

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
    public void Operators_become_wildcards_and_not_equal_values_are_left_out()
    {
        var captured = ElementSimilarity.ParseCaptured("""{"match":{"tag":"button","text":"Send","class":"disabled","title":"Order"},"other":{},"ops":{"text":"startswith","class":"notequal","title":"contains"}}""");

        Assert.Equal("Send*", captured["text"]);
        Assert.Equal("*Order*", captured["title"]);
        Assert.False(captured.ContainsKey("class"));
        Assert.Equal(1, ElementSimilarity.Score("web", captured, Props(("tag", "button"), ("text", "Send order"), ("title", "New order form"))));
    }

    [Fact]
    public void Percentages_are_rounded_down()
    {
        Assert.Equal("89 %", ElementHealing.Percent(0.8999));
        Assert.Equal("90 %", ElementHealing.Percent(0.9));
    }

    [Fact]
    public async Task A_suggest_only_policy_reports_the_element_but_fails_the_step()
    {
        var desktop = RenamedSaveButton();
        var (result, _, healed) = await Run(desktop, new HealingOptions(HealingMode.Suggest, 0.9));

        Assert.Contains("Self-healing found Button \"Save\" (94 % similar), but this task's self-healing policy only suggests", result.Error!.Message);
        var entry = Assert.Single(healed.Entries);
        Assert.False(entry.Used);
        Assert.Null(desktop.LastElement);
    }

    [Fact]
    public async Task Clicks_that_cannot_be_undone_are_only_suggested()
    {
        const string deleteButton = """{"match":{"controltype":"Button","automationid":"btnDelete"},"other":{"name":"Delete invoice","classname":"Button"}}""";
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Missing.Add("btnDelete");
        desktop.Candidates.Add(new ElementCandidate("(//Button)[1]", Props(("controltype", "Button"), ("automationid", "btnDelete2"), ("name", "Delete invoice"), ("classname", "Button"))));

        var (click, _, healed) = await Run(desktop, new HealingOptions(HealingMode.Auto, 0.9), deleteButton, target: "btnDelete");
        Assert.Contains("a click on \"Delete invoice\" cannot be undone", click.Error!.Message);
        Assert.False(Assert.Single(healed.Entries).Used);

        // Other actions, or with the protection off, are healed.
        var (hover, _, _) = await Run(desktop, new HealingOptions(HealingMode.Auto, 0.9), deleteButton, action: "hover", target: "btnDelete");
        Assert.Null(hover.Error);
        var (unprotected, _, _) = await Run(desktop, new HealingOptions(HealingMode.Auto, 0.9, ProtectRiskyClicks: false), deleteButton, target: "btnDelete");
        Assert.Null(unprotected.Error);
        Assert.Equal("Sil", ElementHealing.RiskyWord(Props(("text", "Sil"))));
        Assert.Equal("Gönder", ElementHealing.RiskyWord(Props(("aria-label", "Gönder"))));
        Assert.Null(ElementHealing.RiskyWord(Props(("text", "Save")), Props(("text", "Resend code later"))));
    }

    [Fact]
    public async Task Element_health_reports_how_the_element_was_found_and_how_much_it_drifted()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        // Found by its locator, but a checked property reads differently now (an unchecked one, the name, does not count).
        desktop.Live["btnSave"] = Props(("controltype", "Button"), ("automationid", "btnSave1"), ("name", "Save all"), ("classname", "Button"));
        var health = new CollectingHealthSink();
        var (found, _, _) = await Run(desktop, HealingOptions.Default, health: health);
        Assert.Null(found.Error);
        var entry = Assert.Single(health.Entries);
        Assert.Equal(ElementOutcome.Found, entry.Outcome);
        Assert.InRange(entry.Score!.Value, 0.6, 0.99);

        var healedHealth = new CollectingHealthSink();
        await Run(RenamedSaveButton(), HealingOptions.Default, health: healedHealth);
        Assert.Equal(ElementOutcome.Healed, healedHealth.Entries[0].Outcome);
        Assert.Equal("94 %", ElementHealing.Percent(healedHealth.Entries[0].Score!.Value));

        var failedHealth = new CollectingHealthSink();
        await Run(RenamedSaveButton(), new HealingOptions(HealingMode.Off, 0.9), health: failedHealth);
        Assert.Equal(ElementOutcome.Failed, Assert.Single(failedHealth.Entries).Outcome);

        // Commands without captured properties are not measured.
        var none = new CollectingHealthSink();
        await Run(new DesktopCommandsTests.FakeDesktop(), HealingOptions.Default, properties: null, health: none);
        Assert.Empty(none.Entries);
    }

    [Fact]
    public void Drift_leaves_out_unchecked_text()
    {
        var captured = ElementSimilarity.ParseChecked("""{"match":{"tag":"td","class":"amount"},"other":{"text":"1.250,00"}}""");
        Assert.Equal(1, ElementSimilarity.Drift("web", captured, Props(("tag", "td"), ("class", "amount"), ("text", "990,10"))));
        Assert.Equal(0, ElementSimilarity.Drift("web", captured, Props(("tag", "th"), ("class", "amount"))));
        Assert.True(ElementSimilarity.Drift("web", captured, Props(("tag", "td"), ("class", "total"))) < 0.5);
    }

    [Fact]
    public void Healing_does_not_compare_the_recorded_xpath()
    {
        // The recorder saves the relative XPath as a property; candidates never have one.
        var captured = ElementSimilarity.ParseCaptured("""{"match":{"tag":"button","xpath":"//button[@type='submit']"},"other":{"class":"btn primary","type":"submit"}}""");
        Assert.Equal(1, ElementSimilarity.Score("web", captured, Props(("tag", "button"), ("class", "btn primary"), ("type", "submit"))));
    }

    [Fact]
    public void Drift_compares_only_the_checked_properties()
    {
        const string properties = """{"match":{"tag":"button","xpath":"//button[@type='submit']","index":"2"},"other":{"class":"btn primary","type":"submit","text":"Save"}}""";
        var @checked = ElementSimilarity.ParseChecked(properties);
        Assert.Equal(["tag", "xpath", "index"], @checked.Keys);
        Assert.Equal(["xpath"], ElementSimilarity.Locators(@checked).Keys);

        // The XPath still finds the element (the live read adds it): unchecked changes do not count.
        Assert.Equal(1, ElementSimilarity.Drift("web", @checked, Props(("tag", "button"), ("class", "other"), ("xpath", "//button[@type='submit']"))));
        // It no longer does.
        Assert.Equal(0, ElementSimilarity.Drift("web", @checked, Props(("tag", "button"), ("class", "btn primary"))));
    }

    [Fact]
    public void Drift_weighs_the_checked_xpath_most()
    {
        var @checked = ElementSimilarity.ParseChecked("""{"match":{"tag":"input","id":"email","xpath":"//input[@id='email']"},"other":{}}""");
        var xpathKept = ElementSimilarity.Drift("web", @checked, Props(("tag", "input"), ("id", "mail"), ("xpath", "//input[@id='email']")));
        var idKept = ElementSimilarity.Drift("web", @checked, Props(("tag", "input"), ("id", "email")));
        Assert.True(xpathKept > idKept);
        // Only the tag checked: a matching tag is all there is to compare.
        Assert.Equal(1, ElementSimilarity.Drift("web", ElementSimilarity.ParseChecked("""{"match":{"tag":"td"},"other":{"class":"x"}}"""), Props(("tag", "td"))));
    }
}