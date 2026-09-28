namespace Task1.Agent.Core.Interfaces;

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

    Task<string> GetTextAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary><c>value</c>, <c>text</c>, <c>innerhtml</c>, <c>outerhtml</c>, or any HTML attribute.</summary>
    Task<string?> GetPropertyAsync(string selector, string property, TimeSpan timeout, CancellationToken cancellationToken);

    Task SetPropertyAsync(string selector, string property, string value, TimeSpan timeout, CancellationToken cancellationToken);

    Task ElementScreenshotAsync(string selector, string path, TimeSpan timeout, CancellationToken cancellationToken);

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
