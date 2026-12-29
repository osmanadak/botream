namespace Botream.Agent.Hosting;

/// <summary>
/// One element on the way from a clicked UI Automation element up to its top-level window:
/// its control type (e.g. <c>Button</c>, <c>Document</c>) and, for a <c>Document</c>, the address
/// it shows (its Value), when it could be read.
/// </summary>
public sealed record BrowserUiNode(string ControlType, string? Url = null);

/// <summary>
/// Decides which clicks in a browser are on the browser's own UI (native dialogs, the address bar,
/// permission bubbles, the download bar, built-in pages) rather than on a web page. The Chrome
/// extension picks web page elements; during a web capture with <c>technology: auto</c> the agent
/// captures clicks on the browser's own UI as desktop elements (UI Automation) instead.
/// </summary>
public static class BrowserUiRules
{
    /// <summary>The browser programs whose own UI is captured (process names without .exe).</summary>
    public static readonly IReadOnlyList<string> BrowserProcesses = ["chrome", "msedge", "firefox", "opera", "brave", "vivaldi"];

    /// <summary>Addresses of pages browser extensions cannot script (built-in pages, other extensions, the PDF viewer).</summary>
    private static readonly string[] InternalSchemes =
        ["chrome:", "chrome-extension:", "edge:", "extension:", "brave:", "vivaldi:", "opera:", "moz-extension:", "chrome-untrusted:", "devtools:"];

    /// <summary>True when <paramref name="processName"/> (with or without .exe) is one of <paramref name="browsers"/>, ignoring case.</summary>
    public static bool IsBrowserProcess(string? processName, IEnumerable<string> browsers)
    {
        if (string.IsNullOrWhiteSpace(processName)) return false;
        var name = processName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? processName[..^4] : processName;
        return browsers.Any(browser => browser.Equals(name, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>
    /// True when a <c>WM_NCHITTEST</c> answer is outside the client area (caption, frame, the
    /// minimize / maximize / close buttons): such clicks move or size the window and are never captured.
    /// </summary>
    public static bool IsNonClientHit(int hitTest) => hitTest >= 2;

    /// <summary>
    /// True when a click on the element is captured as browser UI. <paramref name="chain"/> runs
    /// from the clicked element up to its top-level window (it is read only as far as needed).
    /// Not captured: page content (the nearest <c>Document</c> shows a web page), the tab strip
    /// (<c>Tab</c>, <c>TabItem</c> and what is in them) and the title bar, so the user can still
    /// switch tabs and move windows during a capture.
    /// </summary>
    public static bool IsBrowserUi(IEnumerable<BrowserUiNode> chain)
    {
        var any = false;
        foreach (var node in chain)
        {
            any = true;
            switch (node.ControlType)
            {
                case "TitleBar" or "Tab" or "TabItem":
                    return false;
                case "Document":
                    // The nearest document decides: a built-in page (the PDF viewer's toolbar, settings) is browser UI.
                    return IsInternalPage(node.Url);
            }
        }
        return any;
    }

    /// <summary>True for addresses browser extensions cannot reach (chrome://, edge://, chrome-extension://…); unknown is a web page.</summary>
    public static bool IsInternalPage(string? url) =>
        !string.IsNullOrWhiteSpace(url) && InternalSchemes.Any(scheme => url.TrimStart().StartsWith(scheme, StringComparison.OrdinalIgnoreCase));
}
