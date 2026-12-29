using System.Globalization;
using System.Text.RegularExpressions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// Self-healing: an element that is not found by its locator or fallbacks is replaced with the
/// element most similar to the one captured (<see cref="ElementSimilarity"/>), when that one is
/// at least as similar as the run's threshold (settings: Self-healing) and clearly the best. The
/// healing is logged and reported, so the editor can suggest the new locator; otherwise the step
/// fails with the best score in its message. A task whose policy is "suggest" (and a click that
/// cannot be undone, such as Delete or Send) only reports the element found, and the step fails.
/// </summary>
internal static partial class ElementHealing
{
    /// <summary>The healed locator, or null with why the element could not be healed; the best score when there was a candidate.</summary>
    public sealed record Outcome<TLocator>(TLocator? Locator, string? Problem, double? Score = null) where TLocator : class;

    /// <summary>Actions whose effect a wrong element could make permanent.</summary>
    private static readonly HashSet<string> ClickActions = new(StringComparer.OrdinalIgnoreCase) { "click", "doubleclick", "submit" };

    /// <summary>Labels of buttons and links that delete, send, approve or pay (English and Turkish).</summary>
    [GeneratedRegex(@"(?<!\p{L})(delete|remove|send|submit|approve|confirm|pay|transfer|purchase|buy|sign|publish|sil|kald[ıi]r|g[öo]nder|onayla|[öo]de|sat[ıi]n al|imzala|yay[ıi]nla)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex RiskyLabel();

    /// <summary>
    /// A healing attempt for the command, or null when healing is off or the command has no
    /// captured object properties to compare with (elements typed in by hand). <paramref name="original"/>
    /// describes the lost element for the log, <paramref name="originalLocator"/> is reported.
    /// </summary>
    public static Func<Task<Outcome<TLocator>>>? For<TLocator>(
        CommandNode command,
        TaskExecutionContext context,
        string kind,
        string action,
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
                return new Outcome<TLocator>(null, $"Self-healing: the most similar element, {Describe(kind, best)}, is {Percent(score)} similar; {Percent(threshold)} is needed", score);
            }
            if (ambiguous) return new Outcome<TLocator>(null, $"Self-healing: several elements are {Percent(score)} similar, so none can be chosen; capture the element again", score);

            var risky = context.Healing.ProtectRiskyClicks && ClickActions.Contains(action) ? RiskyWord(captured, best.Properties) : null;
            var use = context.Healing.Mode == HealingMode.Auto && risky is null;
            context.HealingSink?.Write(new HealingEntry(command.Id, command.Line, kind, originalLocator, best.Locator, score, best.Properties, use));
            if (!use)
            {
                var why = risky is not null ? $"a click on \"{risky}\" cannot be undone, so it was not used" : "this task's self-healing policy only suggests";
                return new Outcome<TLocator>(null, $"Self-healing found {Describe(kind, best)} ({Percent(score)} similar), but {why}: check and apply the suggestion in the editor", score);
            }

            context.Log(ExecutionLogLevel.Warning, $"Not found: {original}. Self-healed: used {Describe(kind, best)} instead ({Percent(score)} similar); apply the suggestion in the editor so the task stays reliable");
            return new Outcome<TLocator>(toLocator(best.Locator), null, score);
        };
    }

    /// <summary>Rounded down, so 89.6 % is never shown as reaching 90 %.</summary>
    internal static string Percent(double score) => $"{Math.Floor(score * 100).ToString(CultureInfo.InvariantCulture)} %";

    /// <summary>The label (of the captured or the found element) that marks a click as one that cannot be undone, or null.</summary>
    internal static string? RiskyWord(params IReadOnlyDictionary<string, string>[] elements)
    {
        foreach (var properties in elements)
        {
            foreach (var name in new[] { "text", "aria-label", "value", "title", "name" })
            {
                if (properties.GetValueOrDefault(name) is { Length: > 0 and <= 60 } label && RiskyLabel().IsMatch(label)) return label;
            }
        }
        return null;
    }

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
