namespace Botream.Agent.Core.Interfaces;

/// <summary>Browser for <c>browser --action:open --browser:...</c>.</summary>
public enum BrowserKind
{
    /// <summary>The agent machine's default browser.</summary>
    Default,
    Chrome,
    Edge,
    Firefox,
}

public enum WebClickKind
{
    Single,
    Double,
    Right,
}

public sealed record WebTab(string Title, string Url, bool IsCurrent);

public sealed record WebCookie(string Name, string Value, string Domain, string Path, DateTime? Expires);

/// <summary>Cell texts of an HTML table; the first <see cref="HeadRows"/> rows come from its thead.</summary>
public sealed record WebTable(IReadOnlyList<IReadOnlyList<string>> Rows, int HeadRows);

/// <summary>
/// One column of <c>capture --action:extract</c>: where the value is inside an item (an XPath
/// starting with <c>.</c>, <c>.</c> for the item itself, or a CSS selector) and what to read
/// (<c>text</c>, <c>value</c>, <c>href</c>, <c>src</c>, <c>html</c> or an attribute name).
/// </summary>
public sealed record WebExtractColumn(string Name, string Path, string Read);

/// <summary>What <c>capture --action:extract</c> reads: every item, the columns, and how pages are turned.</summary>
/// <param name="ItemSelector">Selector matching every item.</param>
/// <param name="Columns">The values read in each item.</param>
/// <param name="NextSelector">The Next page button; null for one page.</param>
/// <param name="MaxPages">Pages to read at most.</param>
/// <param name="MaxRows">Rows to read at most; 0 for all.</param>
public sealed record WebExtractRequest(string ItemSelector, IReadOnlyList<WebExtractColumn> Columns, string? NextSelector, int MaxPages, int MaxRows);

/// <summary>The rows read (one cell per column, missing values empty), the pages read and why the reading stopped.</summary>
public sealed record WebExtraction(IReadOnlyList<IReadOnlyList<string>> Rows, int Pages, string StopReason);

/// <summary>
/// Browser automation for one task run. Commands act on the current session (the last one
/// opened). Selectors are XPath (starting with <c>/</c> or <c>(</c>) or CSS. Timeouts apply to
/// waiting for the element; the implementation owns all browser resources.
/// </summary>
public interface IWebAutomation : IAsyncDisposable
{
    /// <summary>Opens a new browser session and makes it current. Returns its id.</summary>
    Task<string> OpenAsync(string? url, BrowserKind browser, bool headless, CancellationToken cancellationToken);

    /// <summary>
    /// Makes the session with this id current (the target of the following commands). Throws
    /// <see cref="InvalidOperationException"/> when it was closed.
    /// </summary>
    void Use(string sessionId);

    /// <summary>
    /// Makes the open page (including tabs and pop-ups the site opened) whose title matches
    /// <paramref name="titlePattern"/> current, waiting up to <paramref name="timeout"/> for it.
    /// The pattern may use <c>*</c>/<c>?</c> wildcards and may end with the browser's window
    /// suffix (e.g. <c> - Google Chrome</c>), as window titles do. Throws
    /// <see cref="InvalidOperationException"/> when no page matches.
    /// </summary>
    Task UseByTitleAsync(string titlePattern, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>The browser actually used for a requested kind (<see cref="BrowserKind.Default"/> becomes the machine's default).</summary>
    BrowserKind Resolve(BrowserKind kind);

    /// <summary>Closes the current session; the most recently opened remaining one becomes current.</summary>
    Task CloseAsync(CancellationToken cancellationToken);

    Task NavigateAsync(string url, TimeSpan timeout, CancellationToken cancellationToken);

    Task RefreshAsync(CancellationToken cancellationToken);

    Task BackAsync(CancellationToken cancellationToken);

    Task ForwardAsync(CancellationToken cancellationToken);

    Task ScreenshotAsync(string path, CancellationToken cancellationToken);

    Task<string> GetUrlAsync(CancellationToken cancellationToken);

    Task<string> GetTitleAsync(CancellationToken cancellationToken);

    /// <summary>Runs JavaScript in the page; returns the result as text (null for undefined).</summary>
    Task<string?> ExecuteScriptAsync(string script, CancellationToken cancellationToken);

    Task ClickAsync(string selector, WebClickKind kind, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Replaces the element's text with <paramref name="text"/>.</summary>
    Task TypeAsync(string selector, string text, TimeSpan timeout, CancellationToken cancellationToken);

    Task ClearAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Selects an option of a &lt;select&gt; by value or visible text.</summary>
    Task SelectAsync(string selector, string option, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Selects the option of a &lt;select&gt; at <paramref name="index"/> (1 = first); throws <see cref="InvalidOperationException"/> when there is none.</summary>
    Task SelectIndexAsync(string selector, int index, TimeSpan timeout, CancellationToken cancellationToken);

    Task SetCheckedAsync(string selector, bool isChecked, TimeSpan timeout, CancellationToken cancellationToken);

    Task HoverAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    Task FocusAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Submits the element's form (or the element itself when it is a form).</summary>
    Task SubmitAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    Task ScrollIntoViewAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Waits until the element is visible; throws <see cref="TimeoutException"/> when it does not become visible in time.</summary>
    Task WaitForElementAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Waits until the element is hidden or removed from the page; throws <see cref="TimeoutException"/> when it is still shown.</summary>
    Task WaitForElementHiddenAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>True when at least one element matches right now (no waiting).</summary>
    Task<bool> ExistsAsync(string selector, CancellationToken cancellationToken);

    /// <summary>
    /// The visible elements of the current page (or frame) that a lost element could have become,
    /// for self-healing: those with the tag when given, otherwise the usual interactive ones. Each
    /// with its object properties (as the recorder captures them) and an XPath that finds it.
    /// </summary>
    Task<IReadOnlyList<ElementCandidate>> FindCandidatesAsync(string? tag, CancellationToken cancellationToken);

    /// <summary>
    /// The object properties of the element the selector finds right now (the first match, no
    /// waiting), as <see cref="FindCandidatesAsync"/> reads them; null when it is not there or hidden.
    /// For measuring how much an element changed since it was captured. Each of <paramref name="locators"/>
    /// (property name → XPath) is added, with its XPath as the value, when it still finds this element.
    /// </summary>
    Task<IReadOnlyDictionary<string, string>?> ReadPropertiesAsync(string selector, IReadOnlyDictionary<string, string> locators, CancellationToken cancellationToken);

    /// <summary>
    /// Among the elements matching the selector, the one closest to the anchor in the given
    /// direction, as a selector that finds exactly it. Waits for the anchor and for at least one
    /// match up to the timeout; throws <see cref="TimeoutException"/> when either is missing,
    /// <see cref="InvalidOperationException"/> when no match lies on that side.
    /// </summary>
    Task<string> ResolveNearAsync(string selector, string anchorSelector, AnchorPosition position, TimeSpan timeout, CancellationToken cancellationToken);

    Task<string> GetTextAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Turns the mouse wheel over the element (a list or panel that scrolls inside the page), or
    /// over the middle of the page when <paramref name="selector"/> is null. <paramref name="notches"/>:
    /// positive scrolls up, negative down; one notch is 100 pixels.
    /// </summary>
    Task WheelAsync(string? selector, double notches, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Focuses the element and presses the keys there as the keyboard would: text is typed key by
    /// key (without clearing the field), special keys and shortcuts are pressed.
    /// </summary>
    Task SendKeysAsync(string selector, IReadOnlyList<Input.KeyToken> keys, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// The cell texts of the HTML table the element is (or lies in, or contains), row by row; cells
    /// spanning several columns are repeated so the columns line up. Throws
    /// <see cref="InvalidOperationException"/> when there is no table there.
    /// </summary>
    Task<WebTable> GetTableAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Reads every item matching the request's selector, one row per item, page after page: after a
    /// page the Next button is clicked and the items are read again once they changed. Stops when
    /// the button is missing, disabled or hidden, when the page did not change, at the page or row
    /// limit, or when a page brings no new rows. Missing values are empty; no items is an empty result.
    /// </summary>
    Task<WebExtraction> ExtractAsync(WebExtractRequest request, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// <c>value</c>, <c>text</c>, <c>innerhtml</c>, <c>outerhtml</c>, the states <c>visible</c>,
    /// <c>enabled</c>, <c>checked</c>, a list's <c>selectedtext</c>, <c>selectedindex</c> (1 = first)
    /// and <c>itemcount</c>, the position <c>x</c>, <c>y</c>, <c>width</c>, <c>height</c> (pixels in
    /// the visible part of the page), <c>tag</c>, or any HTML attribute.
    /// </summary>
    Task<string?> GetPropertyAsync(string selector, string property, TimeSpan timeout, CancellationToken cancellationToken);

    Task SetPropertyAsync(string selector, string property, string value, TimeSpan timeout, CancellationToken cancellationToken);

    Task ElementScreenshotAsync(string selector, string path, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Elements of the following commands are looked up inside this iframe (a selector; nested
    /// frames as <c>outer &gt;&gt; inner</c>), or in the page itself when null.
    /// </summary>
    void UseFrame(string? frameSelector);

    /// <summary>
    /// Makes another tab (or pop-up) of the current browser the one commands act on: the first whose
    /// title or URL matches (<c>*</c>/<c>?</c> wildcards), waited for up to the timeout. Throws
    /// <see cref="InvalidOperationException"/> when none matches.
    /// </summary>
    Task SwitchTabAsync(string? titlePattern, string? urlPattern, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Opens a new tab in the current browser and makes it current.</summary>
    Task NewTabAsync(string? url, CancellationToken cancellationToken);

    /// <summary>Closes the current tab; the browser's most recent other tab becomes current.</summary>
    Task CloseTabAsync(CancellationToken cancellationToken);

    /// <summary>Titles and URLs of the current browser's tabs.</summary>
    Task<IReadOnlyList<WebTab>> GetTabsAsync(CancellationToken cancellationToken);

    /// <summary>
    /// Chooses files for an upload: sets them on a file input, or clicks the element and answers
    /// the file dialog the page then opens.
    /// </summary>
    Task UploadAsync(string selector, IReadOnlyList<string> files, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Clicks the element and saves the file the site then downloads. <paramref name="path"/> is
    /// the file to write, or a folder (the site's file name is used). Returns the saved file.
    /// </summary>
    Task<string> DownloadAsync(string selector, string path, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// How alert, confirm and prompt dialogs of pages are answered from now on: accepted (OK, with
    /// <paramref name="promptText"/> for a prompt) or dismissed (Cancel), which is the default.
    /// </summary>
    void SetDialogAnswer(bool accept, string? promptText);

    /// <summary>The message of the last dialog a page showed; null when there was none.</summary>
    string? LastDialogMessage { get; }

    /// <summary>Cookies of the current browser.</summary>
    Task<IReadOnlyList<WebCookie>> GetCookiesAsync(CancellationToken cancellationToken);

    /// <summary>Sets a cookie; without a domain it belongs to the current page's site.</summary>
    Task SetCookieAsync(string name, string value, string? domain, string? path, CancellationToken cancellationToken);

    Task ClearCookiesAsync(CancellationToken cancellationToken);

    /// <summary>Waits for the load event; throws <see cref="TimeoutException"/> when it does not come in time.</summary>
    Task WaitForPageLoadAsync(TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Waits until the URL matches a pattern (<c>*</c> wildcards); throws <see cref="TimeoutException"/> when it does not in time.</summary>
    Task WaitForUrlAsync(string pattern, TimeSpan timeout, CancellationToken cancellationToken);
}

/// <summary>Creates one <see cref="IWebAutomation"/> per task run.</summary>
public interface IWebAutomationFactory
{
    IWebAutomation Create();
}
