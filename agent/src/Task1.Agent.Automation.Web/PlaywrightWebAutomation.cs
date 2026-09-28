using System.Text.RegularExpressions;
using Microsoft.Playwright;
using Task1.Agent.Core.Interfaces;

namespace Task1.Agent.Automation.Web;

/// <summary>Settings for browser automation.</summary>
public sealed class WebAutomationOptions
{
    /// <summary>Used for <see cref="BrowserKind.Default"/> when the system default cannot be automated.</summary>
    public BrowserKind Fallback { get; set; } = BrowserKind.Edge;
}

public sealed class PlaywrightWebAutomationFactory(WebAutomationOptions options) : IWebAutomationFactory
{
    public IWebAutomation Create() => new PlaywrightWebAutomation(options);
}

/// <summary>
/// Playwright-based <see cref="IWebAutomation"/>. Uses the installed Edge/Chrome, so no browser
/// download is needed. Visible Chrome/Edge windows stay open when the task run ends (closing them
/// is up to the task or the user); headless and Firefox browsers are closed with the run.
/// </summary>
public sealed class PlaywrightWebAutomation(WebAutomationOptions options) : IWebAutomation
{
    /// <summary>One opened browser; <see cref="Detached"/> ones outlive the run (see <see cref="DetachedChromium"/>).</summary>
    private sealed record Session(string Id, IBrowser Browser, IPage Page, bool Detached);

    private readonly List<Session> _sessions = [];
    private IPlaywright? _playwright;
    private IPage? _current;

    private IPage Page => _current ?? throw new InvalidOperationException("No browser is open. Use browser --action:open first.");

    public async Task<string> OpenAsync(string? url, BrowserKind kind, bool headless, CancellationToken cancellationToken)
    {
        _playwright ??= await Playwright.CreateAsync();
        var resolved = Resolve(kind);
        var detached = !headless && resolved is BrowserKind.Chrome or BrowserKind.Edge;
        IBrowser browser;
        IPage page;
        if (detached)
        {
            browser = await DetachedChromium.LaunchAsync(_playwright, resolved, cancellationToken);
            // The window's first tab (about:blank) lives in the default context.
            var context = browser.Contexts[0];
            page = context.Pages.FirstOrDefault(candidate => !candidate.IsClosed) ?? await context.NewPageAsync();
        }
        else
        {
            browser = await LaunchAsync(_playwright, resolved, headless);
            page = await browser.NewPageAsync();
        }
        var id = Guid.NewGuid().ToString("N");
        _sessions.Add(new Session(id, browser, page, detached));
        _current = page;
        if (!string.IsNullOrWhiteSpace(url)) await page.GotoAsync(url);
        return id;
    }

    public void Use(string sessionId)
    {
        var session = _sessions.Find(entry => entry.Id == sessionId);
        _current = session?.Page ?? throw new InvalidOperationException("This browser has been closed");
    }

    public async Task UseByTitleAsync(string titlePattern, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (_sessions.Count == 0) throw new InvalidOperationException("No browser is open. Use browser --action:open first.");
        var patterns = BrowserTitle.Patterns(titlePattern);
        var deadline = DateTime.UtcNow + timeout;
        while (true)
        {
            foreach (var page in _sessions.SelectMany(session => session.Browser.Contexts).SelectMany(context => context.Pages).Where(page => !page.IsClosed))
            {
                string title;
                try
                {
                    title = await page.TitleAsync();
                }
                catch (PlaywrightException)
                {
                    continue; // Navigating or closing right now.
                }
                if (patterns.Any(pattern => pattern.IsMatch(title)))
                {
                    _current = page;
                    return;
                }
            }
            if (DateTime.UtcNow >= deadline) throw new InvalidOperationException($"No open browser page has the title '{titlePattern}'");
            await Task.Delay(250, cancellationToken);
        }
    }

    /// <summary>Turns <see cref="BrowserKind.Default"/> into the machine's default browser.</summary>
    public BrowserKind Resolve(BrowserKind kind) =>
        kind == BrowserKind.Default ? DefaultBrowser.Detect() ?? options.Fallback : kind;

    /// <summary>
    /// Chrome and Edge use the installed browsers. Firefox needs Playwright's own build, which is
    /// downloaded once on first use.
    /// </summary>
    private static async Task<IBrowser> LaunchAsync(IPlaywright playwright, BrowserKind kind, bool headless)
    {
        switch (kind)
        {
            case BrowserKind.Chrome:
                return await playwright.Chromium.LaunchAsync(new() { Channel = "chrome", Headless = headless });
            case BrowserKind.Firefox:
                try
                {
                    return await playwright.Firefox.LaunchAsync(new() { Headless = headless });
                }
                catch (PlaywrightException exception) when (exception.Message.Contains("Executable doesn't exist", StringComparison.OrdinalIgnoreCase))
                {
                    if (Microsoft.Playwright.Program.Main(["install", "firefox"]) != 0)
                    {
                        throw new InvalidOperationException("Could not install Firefox for automation on this agent", exception);
                    }
                    return await playwright.Firefox.LaunchAsync(new() { Headless = headless });
                }
            default:
                return await playwright.Chromium.LaunchAsync(new() { Channel = "msedge", Headless = headless });
        }
    }

    public async Task CloseAsync(CancellationToken cancellationToken)
    {
        // The current page may also be a tab or pop-up of the session (see UseByTitleAsync).
        var session = _sessions.FindLast(entry => entry.Page == _current || entry.Browser.Contexts.Any(context => context.Pages.Contains(_current)));
        if (session is null) return;
        _sessions.Remove(session);
        // For a detached browser Browser.CloseAsync would only disconnect; the task asked to close it.
        if (session.Detached) await DetachedChromium.CloseAsync(session.Browser);
        await session.Browser.CloseAsync();
        _current = _sessions.Count > 0 ? _sessions[^1].Page : null;
    }

    public Task NavigateAsync(string url, TimeSpan timeout, CancellationToken cancellationToken) =>
        Page.GotoAsync(url, new() { Timeout = Ms(timeout) });

    public Task RefreshAsync(CancellationToken cancellationToken) => Page.ReloadAsync();

    public Task BackAsync(CancellationToken cancellationToken) => Page.GoBackAsync();

    public Task ForwardAsync(CancellationToken cancellationToken) => Page.GoForwardAsync();

    public Task ScreenshotAsync(string path, CancellationToken cancellationToken) =>
        Page.ScreenshotAsync(new() { Path = path, FullPage = true });

    public Task<string> GetUrlAsync(CancellationToken cancellationToken) => Task.FromResult(Page.Url);

    public Task<string> GetTitleAsync(CancellationToken cancellationToken) => Page.TitleAsync();

    public async Task<string?> ExecuteScriptAsync(string script, CancellationToken cancellationToken)
    {
        var result = await Page.EvaluateAsync(script);
        return result?.ValueKind switch
        {
            null or System.Text.Json.JsonValueKind.Undefined or System.Text.Json.JsonValueKind.Null => null,
            System.Text.Json.JsonValueKind.String => result.Value.GetString(),
            _ => result.Value.GetRawText(),
        };
    }

    public Task ClickAsync(string selector, WebClickKind kind, TimeSpan timeout, CancellationToken cancellationToken) => kind switch
    {
        WebClickKind.Double => Find(selector).DblClickAsync(new() { Timeout = Ms(timeout) }),
        WebClickKind.Right => Find(selector).ClickAsync(new() { Timeout = Ms(timeout), Button = MouseButton.Right }),
        _ => Find(selector).ClickAsync(new() { Timeout = Ms(timeout) }),
    };

    public Task TypeAsync(string selector, string text, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).FillAsync(text, new() { Timeout = Ms(timeout) });

    public Task ClearAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).ClearAsync(new() { Timeout = Ms(timeout) });

    public async Task SelectAsync(string selector, string option, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        // Resolve by option value first, then visible text. (Playwright would otherwise wait for a
        // non-existent option until the timeout.)
        var value = await element.EvaluateAsync<string?>(
            "(select, wanted) => { const options = [...(select.options ?? [])]; const match = options.find(o => o.value === wanted) ?? options.find(o => o.text.trim() === wanted); return match ? match.value : null; }",
            option,
            new() { Timeout = Ms(timeout) });
        if (value is null) throw new InvalidOperationException($"Option '{option}' not found in {selector}");
        await element.SelectOptionAsync(new SelectOptionValue { Value = value }, new() { Timeout = Ms(timeout) });
    }

    public Task SetCheckedAsync(string selector, bool isChecked, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).SetCheckedAsync(isChecked, new() { Timeout = Ms(timeout) });

    public Task HoverAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).HoverAsync(new() { Timeout = Ms(timeout) });

    public Task FocusAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).FocusAsync(new() { Timeout = Ms(timeout) });

    public Task SubmitAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).EvaluateAsync("element => (element.form ?? element).requestSubmit ? (element.form ?? element).requestSubmit() : (element.form ?? element).submit()", null, new() { Timeout = Ms(timeout) });

    public Task ScrollIntoViewAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).ScrollIntoViewIfNeededAsync(new() { Timeout = Ms(timeout) });

    public Task WaitForElementAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).WaitForAsync(new() { State = WaitForSelectorState.Visible, Timeout = Ms(timeout) });

    public Task WaitForElementHiddenAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).WaitForAsync(new() { State = WaitForSelectorState.Hidden, Timeout = Ms(timeout) });

    public async Task<bool> ExistsAsync(string selector, CancellationToken cancellationToken) =>
        await Page.Locator(Normalize(selector)).CountAsync() > 0;

    public Task<string> GetTextAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).InnerTextAsync(new() { Timeout = Ms(timeout) });

    public async Task<string?> GetPropertyAsync(string selector, string property, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        var options = new LocatorEvaluateOptions { Timeout = Ms(timeout) };
        return property.ToLowerInvariant() switch
        {
            "text" => await element.InnerTextAsync(new() { Timeout = Ms(timeout) }),
            "value" => await element.EvaluateAsync<string?>("element => element.value ?? null", null, options),
            "innerhtml" => await element.InnerHTMLAsync(new() { Timeout = Ms(timeout) }),
            "outerhtml" => await element.EvaluateAsync<string>("element => element.outerHTML", null, options),
            _ => await element.GetAttributeAsync(property, new() { Timeout = Ms(timeout) }),
        };
    }

    public Task SetPropertyAsync(string selector, string property, string value, TimeSpan timeout, CancellationToken cancellationToken) =>
        property.ToLowerInvariant() switch
        {
            "value" => Find(selector).FillAsync(value, new() { Timeout = Ms(timeout) }),
            "text" => Find(selector).EvaluateAsync("(element, value) => element.innerText = value", value, new() { Timeout = Ms(timeout) }),
            "innerhtml" => Find(selector).EvaluateAsync("(element, value) => element.innerHTML = value", value, new() { Timeout = Ms(timeout) }),
            _ => Find(selector).EvaluateAsync("(element, [name, value]) => element.setAttribute(name, value)", new[] { property, value }, new() { Timeout = Ms(timeout) }),
        };

    public Task ElementScreenshotAsync(string selector, string path, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).ScreenshotAsync(new() { Path = path, Timeout = Ms(timeout) });

    public Task WaitForPageLoadAsync(TimeSpan timeout, CancellationToken cancellationToken) =>
        Page.WaitForLoadStateAsync(LoadState.Load, new() { Timeout = Ms(timeout) });

    public Task WaitForUrlAsync(string pattern, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var regex = new Regex("^" + Regex.Escape(pattern).Replace("\\*", ".*") + "$", RegexOptions.IgnoreCase);
        return Page.WaitForURLAsync(regex, new() { Timeout = Ms(timeout) });
    }

    public async ValueTask DisposeAsync()
    {
        // Visible Chrome/Edge windows are left open for the user; disposing the driver only
        // drops the automation connection to them.
        foreach (var session in _sessions.Where(session => !session.Detached))
        {
            try
            {
                await session.Browser.CloseAsync();
            }
            catch (PlaywrightException)
            {
                // Already closed by the user or crashed; nothing left to release.
            }
        }
        _sessions.Clear();
        _current = null;
        _playwright?.Dispose();
        _playwright = null;
    }

    /// <summary>XPath when it starts with / or (, otherwise CSS (Playwright's own prefixes are kept).</summary>
    private static string Normalize(string selector) =>
        selector.StartsWith('/') || selector.StartsWith('(') ? $"xpath={selector}" : selector;

    /// <summary>The first matching element (DSL commands act on one element).</summary>
    private ILocator Find(string selector) => Page.Locator(Normalize(selector)).First;

    private static float Ms(TimeSpan timeout) => (float)timeout.TotalMilliseconds;
}
