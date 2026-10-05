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
    /// <summary>
    /// One opened browser; <see cref="Detached"/> ones outlive the run (see <see cref="DetachedChromium"/>).
    /// <see cref="Page"/> is the tab its <c>--browser:$variable$</c> stands for (changed by switching tabs).
    /// </summary>
    private sealed class Session(string id, IBrowser browser, IPage page, bool detached)
    {
        public string Id { get; } = id;

        public IBrowser Browser { get; } = browser;

        public IPage Page { get; set; } = page;

        public bool Detached { get; } = detached;

        public IEnumerable<IPage> Pages => Browser.Contexts.SelectMany(context => context.Pages).Where(candidate => !candidate.IsClosed);
    }

    private readonly List<Session> _sessions = [];
    private readonly HashSet<IBrowserContext> _watchedContexts = [];
    private readonly HashSet<IPage> _watchedPages = [];
    private IPlaywright? _playwright;
    private IPage? _current;
    private string? _frame;
    private bool _acceptDialogs;
    private string? _promptText;

    public string? LastDialogMessage { get; private set; }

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
            // An explicit context, so more tabs can be opened in it later (browser --action:newtab).
            page = await (await browser.NewContextAsync()).NewPageAsync();
        }
        var id = Guid.NewGuid().ToString("N");
        _sessions.Add(new Session(id, browser, page, detached));
        _current = page;
        WatchDialogs(page.Context);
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
        var session = CurrentSession();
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
        await Locate(selector).CountAsync() > 0;

    public async Task<string> ResolveNearAsync(string selector, string anchorSelector, AnchorPosition position, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var anchor = Find(anchorSelector);
        await anchor.WaitForAsync(new() { State = WaitForSelectorState.Visible, Timeout = Ms(timeout) });
        var anchorBox = await anchor.BoundingBoxAsync() ?? throw new InvalidOperationException($"The anchor {anchorSelector} has no position on the page");
        var matches = Locate(selector);
        await matches.First.WaitForAsync(new() { State = WaitForSelectorState.Attached, Timeout = Ms(timeout) });

        var count = await matches.CountAsync();
        var boxes = new List<(double, double, double, double)?>(count);
        for (var i = 0; i < count; i++)
        {
            var box = await matches.Nth(i).BoundingBoxAsync();
            boxes.Add(box is null ? null : (box.X, box.Y, box.Width, box.Height));
        }
        var picked = AnchorMath.Pick(position, (anchorBox.X, anchorBox.Y, anchorBox.Width, anchorBox.Height), boxes);
        if (picked < 0) throw new InvalidOperationException($"None of the {count} elements matching {selector} is {Describe(position)} the anchor {anchorSelector}");
        return $"{Normalize(selector)} >> nth={picked}";
    }

    private static string Describe(AnchorPosition position) => position switch
    {
        AnchorPosition.Right => "to the right of",
        AnchorPosition.Left => "to the left of",
        AnchorPosition.Below => "below",
        AnchorPosition.Above => "above",
        _ => "near",
    };

    public async Task SendKeysAsync(string selector, IReadOnlyList<Task1.Agent.Core.Input.KeyToken> keys, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await element.FocusAsync(new() { Timeout = Ms(timeout) });
        foreach (var token in keys)
        {
            cancellationToken.ThrowIfCancellationRequested();
            // Typed on the page's keyboard (not the element), so a key that moves the focus sends the rest to where it went.
            if (token.Text is { } text) await Page.Keyboard.TypeAsync(text);
            else await Page.Keyboard.PressAsync(PlaywrightKey(token));
        }
    }

    /// <summary>[CTRL+SHIFT+TAB] as Playwright writes it: Control+Shift+Tab.</summary>
    public static string PlaywrightKey(Task1.Agent.Core.Input.KeyToken token)
    {
        var key = token.Key switch
        {
            "ENTER" => "Enter",
            "TAB" => "Tab",
            "ESC" => "Escape",
            "SPACE" => "Space",
            "BACKSPACE" => "Backspace",
            "DELETE" => "Delete",
            "INSERT" => "Insert",
            "HOME" => "Home",
            "END" => "End",
            "PAGEUP" => "PageUp",
            "PAGEDOWN" => "PageDown",
            "UP" => "ArrowUp",
            "DOWN" => "ArrowDown",
            "LEFT" => "ArrowLeft",
            "RIGHT" => "ArrowRight",
            "CAPSLOCK" => "CapsLock",
            "NUMLOCK" => "NumLock",
            "SCROLLLOCK" => "ScrollLock",
            "PRINTSCREEN" => "PrintScreen",
            "PAUSE" => "Pause",
            "APPS" => "ContextMenu",
            "CTRL" => "Control",
            "ALT" => "Alt",
            "SHIFT" => "Shift",
            "WIN" => "Meta",
            { Length: 1 } single when char.IsAsciiLetter(single[0]) => token.Modifiers.Count > 0 ? $"Key{single}" : single.ToLowerInvariant(),
            { Length: 1 } digit => $"Digit{digit}",
            var other => other ?? string.Empty, // F1..F24
        };
        var modifiers = token.Modifiers.Select(modifier => modifier switch
        {
            "CTRL" => "Control",
            "ALT" => "Alt",
            "SHIFT" => "Shift",
            _ => "Meta",
        });
        return string.Join('+', modifiers.Append(key));
    }

    public Task<string> GetTextAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).InnerTextAsync(new() { Timeout = Ms(timeout) });

    /// <summary>
    /// Reads the table around the element in one round trip. Only the table's own rows count (not
    /// those of tables nested in its cells); colspan cells are repeated, rowspan cells carried down.
    /// </summary>
    private const string ReadTableScript = """
        element => {
          const table = element.closest('table') ?? element.querySelector('table');
          if (!table) return null;
          const text = cell => (cell.innerText ?? cell.textContent ?? '').replace(/\s+/g, ' ').trim();
          const grid = [];
          [...table.rows].forEach((row, r) => {
            grid[r] ??= [];
            let c = 0;
            for (const cell of row.cells) {
              while (grid[r][c] !== undefined) c++;
              const value = text(cell);
              for (let dr = 0; dr < Math.max(1, cell.rowSpan); dr++) {
                if (r + dr >= table.rows.length) break;
                grid[r + dr] ??= [];
                for (let dc = 0; dc < Math.max(1, cell.colSpan); dc++) grid[r + dr][c + dc] = value;
              }
              c += Math.max(1, cell.colSpan);
            }
          });
          return {
            rows: grid.map(row => Array.from(row, cell => cell ?? '')),
            headRows: table.tHead ? table.tHead.rows.length : 0,
          };
        }
        """;

    public async Task<WebTable> GetTableAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var read = await Find(selector).EvaluateAsync<System.Text.Json.JsonElement?>(ReadTableScript, null, new LocatorEvaluateOptions { Timeout = Ms(timeout) });
        if (read is not { ValueKind: System.Text.Json.JsonValueKind.Object } table)
        {
            throw new InvalidOperationException($"No HTML table at {selector}: capture the table, one of its cells, or an element that contains it");
        }
        var rows = table.GetProperty("rows").EnumerateArray()
            .Select(row => (IReadOnlyList<string>)row.EnumerateArray().Select(cell => cell.GetString() ?? string.Empty).ToList())
            .ToList();
        return new WebTable(rows, table.GetProperty("headRows").GetInt32());
    }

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
    private ILocator Find(string selector) => Locate(selector).First;

    /// <summary>The elements matching the selector, in the page or in the iframe set with <see cref="UseFrame"/>.</summary>
    private ILocator Locate(string selector)
    {
        if (_frame is null) return Page.Locator(Normalize(selector));
        var frames = _frame.Split(">>", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var frame = Page.FrameLocator(Normalize(frames[0]));
        foreach (var inner in frames.Skip(1)) frame = frame.FrameLocator(Normalize(inner));
        return frame.Locator(Normalize(selector));
    }

    public void UseFrame(string? frameSelector) => _frame = string.IsNullOrWhiteSpace(frameSelector) ? null : frameSelector.Trim();

    // ─── Tabs ──────────────────────────────────────────────────────────

    /// <summary>The browser the current page belongs to (the page may be a tab or pop-up of it).</summary>
    private Session? CurrentSession() =>
        _sessions.FindLast(entry => entry.Page == _current || entry.Browser.Contexts.Any(context => context.Pages.Contains(_current)));

    private Session RequireSession() => CurrentSession() ?? throw new InvalidOperationException("No browser is open. Use browser --action:open first.");

    private void MakeCurrent(Session session, IPage page)
    {
        session.Page = page;
        _current = page;
    }

    public async Task SwitchTabAsync(string? titlePattern, string? urlPattern, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var session = RequireSession();
        var titles = titlePattern is null ? null : BrowserTitle.Patterns(titlePattern);
        var url = urlPattern is null ? null : Wildcard(urlPattern);
        var deadline = DateTime.UtcNow + timeout;
        while (true)
        {
            foreach (var page in session.Pages)
            {
                if (url is not null && !url.IsMatch(page.Url)) continue;
                if (titles is not null)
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
                    if (!titles.Any(pattern => pattern.IsMatch(title))) continue;
                }
                MakeCurrent(session, page);
                await page.BringToFrontAsync();
                return;
            }
            if (DateTime.UtcNow >= deadline)
            {
                throw new InvalidOperationException($"No tab of this browser has {(titlePattern is null ? $"a URL like '{urlPattern}'" : $"the title '{titlePattern}'")}");
            }
            await Task.Delay(250, cancellationToken);
        }
    }

    public async Task NewTabAsync(string? url, CancellationToken cancellationToken)
    {
        var session = RequireSession();
        var page = await Page.Context.NewPageAsync();
        MakeCurrent(session, page);
        if (!string.IsNullOrWhiteSpace(url)) await page.GotoAsync(url);
    }

    public async Task CloseTabAsync(CancellationToken cancellationToken)
    {
        var session = RequireSession();
        var closing = Page;
        var next = session.Pages.LastOrDefault(page => page != closing)
            ?? throw new InvalidOperationException("This is the browser's last tab; use browser --action:close to close the browser");
        await closing.CloseAsync();
        MakeCurrent(session, next);
        await next.BringToFrontAsync();
    }

    public async Task<IReadOnlyList<WebTab>> GetTabsAsync(CancellationToken cancellationToken)
    {
        var tabs = new List<WebTab>();
        foreach (var page in RequireSession().Pages)
        {
            string title;
            try
            {
                title = await page.TitleAsync();
            }
            catch (PlaywrightException)
            {
                title = string.Empty; // Navigating right now.
            }
            tabs.Add(new WebTab(title, page.Url, page == _current));
        }
        return tabs;
    }

    // ─── Files ─────────────────────────────────────────────────────────

    public async Task UploadAsync(string selector, IReadOnlyList<string> files, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        var isFileInput = await element.EvaluateAsync<bool>("element => element instanceof HTMLInputElement && element.type === 'file'", null, new() { Timeout = Ms(timeout) });
        if (isFileInput)
        {
            await element.SetInputFilesAsync(files, new() { Timeout = Ms(timeout) });
            return;
        }
        // A button or drop zone: clicking it opens the file dialog, which is answered here.
        var chooser = await Page.RunAndWaitForFileChooserAsync(() => element.ClickAsync(new() { Timeout = Ms(timeout) }), new() { Timeout = Ms(timeout) });
        await chooser.SetFilesAsync(files);
    }

    public async Task<string> DownloadAsync(string selector, string path, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var download = await Page.RunAndWaitForDownloadAsync(() => Find(selector).ClickAsync(new() { Timeout = Ms(timeout) }), new() { Timeout = Ms(timeout) });
        var target = Directory.Exists(path) || path.EndsWith('\\') || path.EndsWith('/')
            ? Path.Combine(path, Path.GetFileName(download.SuggestedFilename))
            : path;
        var folder = Path.GetDirectoryName(target);
        if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
        // Waits until the download is complete; a failed one throws with the browser's reason.
        await download.SaveAsAsync(target);
        return target;
    }

    // ─── Dialogs ───────────────────────────────────────────────────────

    public void SetDialogAnswer(bool accept, string? promptText)
    {
        _acceptDialogs = accept;
        _promptText = promptText;
    }

    /// <summary>Answers the dialogs of every page of the context, including tabs and pop-ups opened later.</summary>
    private void WatchDialogs(IBrowserContext context)
    {
        if (!_watchedContexts.Add(context)) return;
        context.Page += (_, page) => WatchDialogs(page);
        foreach (var page in context.Pages) WatchDialogs(page);
    }

    private void WatchDialogs(IPage page)
    {
        lock (_watchedPages)
        {
            if (!_watchedPages.Add(page)) return;
        }
        page.Dialog += async (_, dialog) =>
        {
            try
            {
                // "Leave this page?" must not keep a tab or browser from closing.
                if (dialog.Type.Equals("beforeunload", StringComparison.OrdinalIgnoreCase))
                {
                    await dialog.AcceptAsync();
                    return;
                }
                LastDialogMessage = dialog.Message;
                if (_acceptDialogs) await dialog.AcceptAsync(_promptText);
                else await dialog.DismissAsync();
            }
            catch (PlaywrightException)
            {
                // The page closed, or the dialog was answered by the user.
            }
        };
    }

    // ─── Cookies ───────────────────────────────────────────────────────

    public async Task<IReadOnlyList<WebCookie>> GetCookiesAsync(CancellationToken cancellationToken) =>
        (await Page.Context.CookiesAsync()).Select(cookie => new WebCookie(
            cookie.Name,
            cookie.Value,
            cookie.Domain,
            cookie.Path,
            cookie.Expires > 0 ? DateTimeOffset.FromUnixTimeMilliseconds((long)(cookie.Expires * 1000)).LocalDateTime : null)).ToList();

    public Task SetCookieAsync(string name, string value, string? domain, string? path, CancellationToken cancellationToken)
    {
        var cookie = new Cookie { Name = name, Value = value };
        if (string.IsNullOrWhiteSpace(domain))
        {
            if (!Page.Url.StartsWith("http", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Open the site first, or give the cookie's --domain");
            cookie.Url = Page.Url;
        }
        else
        {
            cookie.Domain = domain;
            cookie.Path = string.IsNullOrWhiteSpace(path) ? "/" : path;
        }
        return Page.Context.AddCookiesAsync([cookie]);
    }

    public Task ClearCookiesAsync(CancellationToken cancellationToken) => Page.Context.ClearCookiesAsync();

    private static Regex Wildcard(string pattern) =>
        new("^" + Regex.Escape(pattern).Replace("\\*", ".*").Replace("\\?", ".") + "$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static float Ms(TimeSpan timeout) => (float)timeout.TotalMilliseconds;
}
