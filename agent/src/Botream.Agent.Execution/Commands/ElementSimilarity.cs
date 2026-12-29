using System.Text.Json;
using System.Text.RegularExpressions;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// How similar a live element is to the one captured (0 … 1), by the object properties saved
/// with the command (<c>--properties</c>, element-properties.ts in @botream/shared). The tag (web)
/// or control type (desktop) must be the same; identifying properties (id, name, test ids) weigh
/// most, then what the element says (text, labels), then the rest. Positional properties (DOM
/// path, index) are left out: they change whenever the page or window changes.
/// </summary>
public static class ElementSimilarity
{
    private static readonly IReadOnlyDictionary<string, double> WebWeights = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase)
    {
        ["id"] = 3, ["name"] = 3, ["data-testid"] = 3, ["data-test"] = 3, ["data-test-id"] = 3, ["data-qa"] = 3, ["data-cy"] = 3,
        ["text"] = 2.5, ["aria-label"] = 2, ["placeholder"] = 2,
        ["title"] = 1.5, ["alt"] = 1.5, ["href"] = 1.5,
        ["type"] = 1, ["role"] = 1, ["for"] = 1, ["src"] = 1, ["class"] = 1,
        ["value"] = 0.5,
    };

    private static readonly IReadOnlyDictionary<string, double> DesktopWeights = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase)
    {
        ["automationid"] = 3, ["name"] = 3, ["classname"] = 1, ["helptext"] = 1,
    };

    /// <summary>Properties whose words count (labels and text); the rest are compared as a whole.</summary>
    private static readonly HashSet<string> Wordy = new(StringComparer.OrdinalIgnoreCase) { "text", "aria-label", "placeholder", "title", "alt", "name", "helptext" };

    /// <summary>
    /// Never compared: locators rather than properties of the element (the DOM path, the relative
    /// XPath the recorder saves, the index), which change whenever the layout does and are not read
    /// from live elements.
    /// </summary>
    private static readonly HashSet<string> Positional = new(StringComparer.OrdinalIgnoreCase) { "path", "xpath", "index" };

    /// <summary>
    /// The properties of a <c>--properties</c> value (checked and unchecked alike: all describe the
    /// element), or an empty dictionary when it is missing or not valid. A property's operator
    /// (<c>"ops"</c>) becomes a wildcard pattern: Contains <c>*v*</c>, Starts with <c>v*</c>, Ends
    /// with <c>*v</c>; a Not equal to value is left out, since it does not describe the element.
    /// </summary>
    public static IReadOnlyDictionary<string, string> ParseCaptured(string? json) => Parse(json, checkedOnly: false);

    /// <summary>
    /// Only the properties the developer checked (<c>"match"</c>): what the locator is built from,
    /// and what selector health compares.
    /// </summary>
    public static IReadOnlyDictionary<string, string> ParseChecked(string? json) => Parse(json, checkedOnly: true);

    /// <summary>The checked properties that are locators (web <c>xpath</c>, <c>path</c>): verified on the live element.</summary>
    public static IReadOnlyDictionary<string, string> Locators(IReadOnlyDictionary<string, string> properties) =>
        properties.Where(property => LocatorProperties.Contains(property.Key)).ToDictionary(property => property.Key, property => property.Value, StringComparer.OrdinalIgnoreCase);

    private static readonly HashSet<string> LocatorProperties = new(StringComparer.OrdinalIgnoreCase) { "xpath", "path" };

    private static IReadOnlyDictionary<string, string> Parse(string? json, bool checkedOnly)
    {
        var properties = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(json)) return properties;
        try
        {
            using var document = JsonDocument.Parse(json);
            var ops = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (document.RootElement.TryGetProperty("ops", out var opValues) && opValues.ValueKind == JsonValueKind.Object)
            {
                foreach (var op in opValues.EnumerateObject())
                {
                    if (op.Value.ValueKind == JsonValueKind.String) ops[op.Name] = op.Value.GetString()!;
                }
            }
            foreach (var group in checkedOnly ? new[] { "match" } : new[] { "match", "other" })
            {
                if (!document.RootElement.TryGetProperty(group, out var values) || values.ValueKind != JsonValueKind.Object) continue;
                foreach (var property in values.EnumerateObject())
                {
                    var value = property.Value.ValueKind == JsonValueKind.String ? property.Value.GetString() : property.Value.ToString();
                    if (string.IsNullOrEmpty(value)) continue;
                    var pattern = (ops.TryGetValue(property.Name, out var op) ? op : null) switch
                    {
                        "notequal" => null,
                        "contains" => $"*{value}*",
                        "startswith" => $"{value}*",
                        "endswith" => $"*{value}",
                        _ => value,
                    };
                    if (pattern is not null) properties.TryAdd(property.Name, pattern);
                }
            }
        }
        catch (JsonException)
        {
            properties.Clear();
        }
        return properties;
    }

    /// <summary>The gate property: the HTML tag on the web, the control type on the desktop.</summary>
    public static string GateProperty(string kind) => kind == "desktop" ? "controltype" : "tag";

    /// <summary>0 … 1; 0 when the gate (tag / control type) differs or nothing comparable was captured.</summary>
    public static double Score(string kind, IReadOnlyDictionary<string, string> captured, IReadOnlyDictionary<string, string> candidate) =>
        Score(kind, captured, candidate, Positional, null);

    /// <summary>
    /// How much the element a locator found still matches the properties the developer checked
    /// (<see cref="ParseChecked"/>), 0 … 1, for the selector health report. A checked XPath weighs
    /// most: <paramref name="live"/> holds it (with its captured value) only when it still finds
    /// this element. The index is left out (it only picks among the matches); with nothing else
    /// checked besides the tag / control type, a match of that is all that can be said (1).
    /// </summary>
    public static double Drift(string kind, IReadOnlyDictionary<string, string> @checked, IReadOnlyDictionary<string, string> live) =>
        Score(kind, @checked, live, IndexOnly, DriftWeights);

    private static readonly HashSet<string> IndexOnly = new(StringComparer.OrdinalIgnoreCase) { "index" };

    /// <summary>Checked locators count most: the XPath built from identifying properties, then the DOM path.</summary>
    private static readonly IReadOnlyDictionary<string, double> DriftWeights = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase)
    {
        ["xpath"] = 4, ["path"] = 3,
    };

    private static double Score(string kind, IReadOnlyDictionary<string, string> captured, IReadOnlyDictionary<string, string> candidate, HashSet<string> skip, IReadOnlyDictionary<string, double>? extraWeights)
    {
        var gate = GateProperty(kind);
        if (captured.TryGetValue(gate, out var wanted) && (!Lookup(candidate, gate, out var actual) || Similarity(gate, wanted, actual) < 1)) return 0;

        var weights = kind == "desktop" ? DesktopWeights : WebWeights;
        double total = 0, earned = 0;
        foreach (var (name, value) in captured)
        {
            if (name.Equals(gate, StringComparison.OrdinalIgnoreCase) || skip.Contains(name)) continue;
            // Attributes the table does not know (aria-*, data-*) count like a plain attribute.
            var weight = extraWeights?.TryGetValue(name, out var extra) == true ? extra
                : weights.TryGetValue(name, out var known) ? known
                : kind == "desktop" ? 0 : 1;
            if (weight <= 0) continue;
            total += weight;
            if (Lookup(candidate, name, out var other)) earned += weight * Similarity(name, value, other);
        }
        // Nothing comparable besides the gate: the same tag / control type is all that can be said.
        return total == 0 ? (extraWeights is null ? 0 : 1) : earned / total;
    }

    /// <summary>The best candidate and its score, and whether another one is just as good (then none can be chosen safely).</summary>
    public static (ElementCandidate? Best, double Score, bool Ambiguous) Best(string kind, IReadOnlyDictionary<string, string> captured, IEnumerable<ElementCandidate> candidates)
    {
        ElementCandidate? best = null;
        double bestScore = 0, second = 0;
        foreach (var candidate in candidates)
        {
            var score = Score(kind, captured, candidate.Properties);
            if (score > bestScore)
            {
                second = bestScore;
                bestScore = score;
                best = candidate;
            }
            else if (score > second)
            {
                second = score;
            }
        }
        return (best, bestScore, best is not null && bestScore - second < AmbiguityMargin);
    }

    /// <summary>Two candidates closer than this cannot be told apart.</summary>
    public const double AmbiguityMargin = 0.02;

    private static bool Lookup(IReadOnlyDictionary<string, string> properties, string name, out string value)
    {
        if (properties.TryGetValue(name, out value!) && value.Length > 0) return true;
        foreach (var (key, found) in properties)
        {
            if (key.Equals(name, StringComparison.OrdinalIgnoreCase) && found.Length > 0)
            {
                value = found;
                return true;
            }
        }
        value = string.Empty;
        return false;
    }

    /// <summary>0 … 1 for one property: wildcards and exact matches count fully, the rest by edit distance (and shared words for labels).</summary>
    internal static double Similarity(string name, string captured, string actual)
    {
        var a = Normalize(captured);
        var b = Normalize(actual);
        if (a == b) return 1;
        if (a.Contains('*') && Regex.IsMatch(b, "^" + Regex.Escape(a).Replace("\\*", ".*") + "$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return 1;
        if (name.Equals("class", StringComparison.OrdinalIgnoreCase)) return Jaccard(a, b);
        var edit = EditSimilarity(a, b);
        return Wordy.Contains(name) ? Math.Max(edit, Jaccard(a, b)) : edit;
    }

    private static string Normalize(string value) => Regex.Replace(value.Trim(), @"\s+", " ").ToLowerInvariant();

    private static double Jaccard(string a, string b)
    {
        var left = a.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
        var right = b.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
        if (left.Count == 0 && right.Count == 0) return 1;
        var union = left.Union(right).Count();
        return union == 0 ? 0 : (double)left.Intersect(right).Count() / union;
    }

    /// <summary>1 − Levenshtein distance / longer length.</summary>
    private static double EditSimilarity(string a, string b)
    {
        if (a.Length == 0 || b.Length == 0) return 0;
        var previous = new int[b.Length + 1];
        var current = new int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++) previous[j] = j;
        for (var i = 1; i <= a.Length; i++)
        {
            current[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                current[j] = Math.Min(Math.Min(current[j - 1] + 1, previous[j] + 1), previous[j - 1] + cost);
            }
            (previous, current) = (current, previous);
        }
        return 1 - (double)previous[b.Length] / Math.Max(a.Length, b.Length);
    }
}
