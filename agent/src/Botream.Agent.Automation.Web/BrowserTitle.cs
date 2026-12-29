using System.Text.RegularExpressions;

namespace Botream.Agent.Automation.Web;

/// <summary>
/// Matches page titles against window title patterns. A browser window's title is the page title
/// plus the browser name (<c>Orders - Google Chrome</c>, <c>Orders - Personal - Microsoft Edge</c>),
/// while Playwright reports the page title alone, so the suffix is ignored.
/// </summary>
public static partial class BrowserTitle
{
    /// <summary>The pattern as given, and without the browser suffix when it has one.</summary>
    public static IReadOnlyList<Regex> Patterns(string titlePattern)
    {
        var candidates = new List<string> { titlePattern.Trim() };
        var withoutBrowser = BrowserName().Replace(candidates[0], string.Empty);
        if (withoutBrowser != candidates[0])
        {
            candidates.Add(withoutBrowser);
            // Edge may add "and N more pages" and the profile name: "Orders and 2 more pages - Work - Microsoft Edge".
            var withoutProfile = EdgeProfile().Replace(withoutBrowser, string.Empty);
            candidates.Add(EdgeMorePages().Replace(withoutProfile, string.Empty));
            candidates.Add(EdgeMorePages().Replace(withoutBrowser, string.Empty));
        }
        return candidates.Where(candidate => candidate.Trim().Length > 0).Distinct().Select(Wildcard).ToList();
    }

    private static Regex Wildcard(string pattern) =>
        new("^" + Regex.Escape(pattern.Trim()).Replace("\\*", ".*").Replace("\\?", ".") + "$", RegexOptions.IgnoreCase | RegexOptions.Singleline);

    /// <summary>" - Google Chrome", " — Mozilla Firefox", " - Microsoft​ Edge" (Edge adds a zero-width space).</summary>
    [GeneratedRegex(@"\s+[-–—]\s+(Google Chrome|Chromium|Microsoft​?\s?Edge|Mozilla Firefox|Firefox)\*?$", RegexOptions.IgnoreCase)]
    private static partial Regex BrowserName();

    [GeneratedRegex(@"\s+[-–—]\s+[^-–—]+$")]
    private static partial Regex EdgeProfile();

    [GeneratedRegex(@"\s+and \d+ more pages?$", RegexOptions.IgnoreCase)]
    private static partial Regex EdgeMorePages();
}
