using System.Globalization;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;

namespace Task1.Agent.Execution.Commands;

/// <summary>
/// Self-healing: an element that is not found by its locator or fallbacks is replaced with the
/// element most similar to the one captured (<see cref="ElementSimilarity"/>), when that one is
/// at least as similar as the run's threshold (settings: Self-healing) and clearly the best. The
/// healing is logged and reported, so the editor can suggest the new locator; otherwise the step
/// fails with the best score in its message.
/// </summary>
internal static class ElementHealing
{
    /// <summary>The healed locator, or null with why the element could not be healed.</summary>
    public sealed record Outcome<TLocator>(TLocator? Locator, string? Problem) where TLocator : class;

    /// <summary>
    /// A healing attempt for the command, or null when healing is off or the command has no
    /// captured object properties to compare with (elements typed in by hand). <paramref name="original"/>
    /// describes the lost element for the log, <paramref name="originalLocator"/> is reported.
    /// </summary>
    public static Func<Task<Outcome<TLocator>>>? For<TLocator>(
        CommandNode command,
        TaskExecutionContext context,
        string kind,
        string original,
        string originalLocator,
        Func<string?, Task<IReadOnlyList<ElementCandidate>>> candidates,
        Func<string, TLocator> toLocator)
        where TLocator : class
    {
        if (!context.Healing.Enabled) return null;
        var captured = ElementSimilarity.ParseCaptured(command.Param("properties"));
        if (captured.Count == 0) return null;
        return async () =>
        {
            IReadOnlyList<ElementCandidate> found;
            try
            {
                found = await candidates(captured.GetValueOrDefault(ElementSimilarity.GateProperty(kind)));
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                return new Outcome<TLocator>(null, $"Self-healing could not look for similar elements: {exception.Message.Split('\n')[0]}");
            }
            var (best, score, ambiguous) = ElementSimilarity.Best(kind, captured, found);
            var threshold = context.Healing.Threshold;
            if (best is null) return new Outcome<TLocator>(null, $"Self-healing found no element like it ({found.Count} checked)");
            if (score < threshold)
            {
                return new Outcome<TLocator>(null, $"Self-healing: the most similar element, {Describe(kind, best)}, is {Percent(score)} similar; {Percent(threshold)} is needed");
            }
            if (ambiguous) return new Outcome<TLocator>(null, $"Self-healing: several elements are {Percent(score)} similar, so none can be chosen; capture the element again");

            context.Log(ExecutionLogLevel.Warning, $"Not found: {original}. Self-healed: used {Describe(kind, best)} instead ({Percent(score)} similar); apply the suggestion in the editor so the task stays reliable");
            context.HealingSink?.Write(new HealingEntry(command.Id, command.Line, kind, originalLocator, best.Locator, score, best.Properties));
            return new Outcome<TLocator>(toLocator(best.Locator), null);
        };
    }

    /// <summary>Rounded down, so 89.6 % is never shown as reaching 90 %.</summary>
    internal static string Percent(double score) => $"{Math.Floor(score * 100).ToString(CultureInfo.InvariantCulture)} %";

    /// <summary>`button "Save"`, `Edit #15`: the kind of element and what identifies it.</summary>
    private static string Describe(string kind, ElementCandidate candidate)
    {
        var properties = candidate.Properties;
        var type = properties.GetValueOrDefault(ElementSimilarity.GateProperty(kind)) ?? "element";
        var label = kind == "desktop"
            ? properties.GetValueOrDefault("name") ?? properties.GetValueOrDefault("automationid")
            : properties.GetValueOrDefault("text") ?? properties.GetValueOrDefault("aria-label") ?? properties.GetValueOrDefault("placeholder") ?? properties.GetValueOrDefault("id") ?? properties.GetValueOrDefault("name");
        return string.IsNullOrWhiteSpace(label) ? type : $"{type} \"{(label.Length > 40 ? label[..39] + "…" : label)}\"";
    }
}
