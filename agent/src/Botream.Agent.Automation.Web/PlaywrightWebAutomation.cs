using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Interop;

namespace Botream.Agent.Automation.Web;

/// <summary>Settings for browser automation.</summary>
public sealed class WebAutomationOptions
{
    /// <summary>Used for <see cref="BrowserKind.Default"/> when the system default cannot be automated.</summary>
    public BrowserKind Fallback { get; set; } = BrowserKind.Edge;

    /// <summary>
    /// A pointer moves to the element each action works on, which is framed and named ("Click",
    /// "Type"), so the person watching sees which step runs. Only in visible browsers.
    /// </summary>
    public bool ShowActions { get; set; } = true;

    /// <summary>Show actions in headless browsers too (tests).</summary>
    public bool ShowActionsWhenHeadless { get; set; }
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
    private sealed class Session(string id, IBrowser browser, IPage page, bool detached, bool headless = false)
    {
        public string Id { get; } = id;

        public bool Headless { get; } = headless;

        public IBrowser Browser { get; } = browser;

        public IPage Page { get; set; } = page;

        public bool Detached { get; } = detached;

        /// <summary>
        /// A snapshot: Playwright adds pages to these lists from its own thread (pop-ups, new tabs), so
        /// they are copied (ToArray copies without enumerating) before they are looked through.
        /// </summary>
        public IEnumerable<IPage> Pages => Browser.Contexts.ToArray().SelectMany(context => context.Pages.ToArray()).Where(candidate => !candidate.IsClosed).ToList();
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

    internal IPage Page => _current ?? throw new InvalidOperationException("No browser is open. Use browser --action:open first.");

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
        _sessions.Add(new Session(id, browser, page, detached, headless));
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
            foreach (var page in _sessions.ToArray().SelectMany(session => session.Browser.Contexts.ToArray()).SelectMany(context => context.Pages.ToArray()).Where(page => !page.IsClosed).ToList())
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

    public async Task ClickAsync(string selector, WebClickKind kind, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        switch (kind)
        {
            case WebClickKind.Double:
                await IndicateAsync(element, "Double-click", timeout);
                await element.DblClickAsync(new() { Timeout = Ms(timeout) });
                break;
            case WebClickKind.Right:
                await IndicateAsync(element, "Right-click", timeout);
                await element.ClickAsync(new() { Timeout = Ms(timeout), Button = MouseButton.Right });
                break;
            default:
                await IndicateAsync(element, "Click", timeout);
                await element.ClickAsync(new() { Timeout = Ms(timeout) });
                break;
        }
    }

    public async Task TypeAsync(string selector, string text, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Type", timeout);
        await element.FillAsync(text, new() { Timeout = Ms(timeout) });
    }

    public async Task ClearAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Clear", timeout);
        await element.ClearAsync(new() { Timeout = Ms(timeout) });
    }

    public async Task SelectAsync(string selector, string option, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Select", timeout);
        // Resolve by option value first, then visible text. (Playwright would otherwise wait for a
        // non-existent option until the timeout.)
        var value = await element.EvaluateAsync<string?>(
            "(select, wanted) => { const options = [...(select.options ?? [])]; const match = options.find(o => o.value === wanted) ?? options.find(o => o.text.trim() === wanted); return match ? match.value : null; }",
            option,
            new() { Timeout = Ms(timeout) });
        if (value is null) throw new InvalidOperationException($"Option '{option}' not found in {selector}");
        await element.SelectOptionAsync(new SelectOptionValue { Value = value }, new() { Timeout = Ms(timeout) });
    }

    public async Task SelectIndexAsync(string selector, int index, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Select", timeout);
        var count = await element.EvaluateAsync<int>("select => select.options?.length ?? 0", null, new() { Timeout = Ms(timeout) });
        if (index < 1 || index > count) throw new InvalidOperationException($"No option {index} in {selector}: it has {count} option(s)");
        await element.SelectOptionAsync(new SelectOptionValue { Index = index - 1 }, new() { Timeout = Ms(timeout) });
    }

    public async Task SetCheckedAsync(string selector, bool isChecked, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, isChecked ? "Check" : "Uncheck", timeout);
        await element.SetCheckedAsync(isChecked, new() { Timeout = Ms(timeout) });
    }

    public async Task HoverAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Hover", timeout);
        await element.HoverAsync(new() { Timeout = Ms(timeout) });
    }

    public async Task FocusAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Focus", timeout);
        await element.FocusAsync(new() { Timeout = Ms(timeout) });
    }

    public async Task SubmitAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken)
    {
        await IndicateAsync(Find(selector), "Submit", timeout);
        await Find(selector).EvaluateAsync("element => (element.form ?? element).requestSubmit ? (element.form ?? element).requestSubmit() : (element.form ?? element).submit()", null, new() { Timeout = Ms(timeout) });
    }

    public Task ScrollIntoViewAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).ScrollIntoViewIfNeededAsync(new() { Timeout = Ms(timeout) });

    public Task WaitForElementAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).WaitForAsync(new() { State = WaitForSelectorState.Visible, Timeout = Ms(timeout) });

    public Task WaitForElementHiddenAsync(string selector, TimeSpan timeout, CancellationToken cancellationToken) =>
        Find(selector).WaitForAsync(new() { State = WaitForSelectorState.Hidden, Timeout = Ms(timeout) });

    public async Task<bool> ExistsAsync(string selector, CancellationToken cancellationToken) =>
        await Locate(selector).CountAsync() > 0;

    public async Task<IReadOnlyList<ElementCandidate>> FindCandidatesAsync(string? tag, CancellationToken cancellationToken)
    {
        var css = tag is not null && Regex.IsMatch(tag, "^[A-Za-z][A-Za-z0-9-]*$")
            ? tag.ToLowerInvariant()
            : "a, button, input, select, textarea, label, option, summary, [role], [onclick], [tabindex], [contenteditable], [data-testid], [data-test], [data-qa], [data-cy]";
        return ToCandidates(await Locate("css=" + css).EvaluateAllAsync<System.Text.Json.JsonElement>(CandidatesScript, MaxCandidates));
    }

    public async Task<IReadOnlyDictionary<string, string>?> ReadPropertiesAsync(string selector, IReadOnlyDictionary<string, string> locators, CancellationToken cancellationToken)
    {
        // The element the action uses (the first match), read only when it is there and visible right now.
        var element = Locate(selector).First;
        var found = ToCandidates(await element.EvaluateAllAsync<System.Text.Json.JsonElement>(CandidatesScript, 1));
        if (found.Count == 0) return null;
        var properties = new Dictionary<string, string>(found[0].Properties, StringComparer.OrdinalIgnoreCase);
        if (locators.Count > 0)
        {
            // Each locator XPath that still finds this element (evaluated in its own document, so in frames too).
            var names = locators.Keys.ToArray();
            var hits = await element.EvaluateAsync<bool[]>(
                """
                (element, xpaths) => xpaths.map((xpath) => {
                  try {
                    const result = element.ownerDocument.evaluate(xpath, element.ownerDocument, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
                    for (let i = 0; i < result.snapshotLength; i++) if (result.snapshotItem(i) === element) return true;
                  } catch { /* not a valid XPath */ }
                  return false;
                })
                """,
                names.Select(name => locators[name]).ToArray());
            for (var i = 0; i < names.Length; i++)
            {
                if (hits[i]) properties[names[i]] = locators[names[i]];
            }
        }
        return properties;
    }

    private static List<ElementCandidate> ToCandidates(System.Text.Json.JsonElement found)
    {
        var candidates = new List<ElementCandidate>();
        foreach (var item in found.EnumerateArray())
        {
            var properties = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in item.GetProperty("properties").EnumerateObject())
            {
                if (property.Value.GetString() is { Length: > 0 } value) properties[property.Name] = value;
            }
            candidates.Add(new ElementCandidate(item.GetProperty("xpath").GetString()!, properties));
        }
        return candidates;
    }

    private const int MaxCandidates = 3000;

    /// <summary>
    /// Properties as the extension's recorder captures them (extension/src/content/properties.ts),
    /// of visible elements only, with each one's absolute DOM XPath.
    /// </summary>
    private const string CandidatesScript = """
        (elements, max) => {
          const listed = ['placeholder', 'aria-label', 'title', 'alt', 'role', 'href', 'src', 'for', 'value', 'data-testid', 'data-test', 'data-test-id', 'data-qa', 'data-cy'];
          const position = (element) => {
            const parent = element.parentElement;
            if (!parent) return 0;
            const same = [...parent.children].filter((child) => child.localName === element.localName);
            return same.length > 1 ? same.indexOf(element) + 1 : 0;
          };
          const xpath = (element) => {
            const steps = [];
            for (let current = element; current; current = current.parentElement) {
              const index = position(current);
              steps.unshift(index > 0 ? `${current.localName.toLowerCase()}[${index}]` : current.localName.toLowerCase());
            }
            return '/' + steps.join('/');
          };
          const result = [];
          for (const element of elements) {
            if (result.length >= max) break;
            const box = element.getBoundingClientRect();
            if (box.width === 0 && box.height === 0) continue;
            const style = getComputedStyle(element);
            if (style.visibility === 'hidden' || style.display === 'none') continue;
            const properties = { tag: element.localName.toLowerCase() };
            const add = (name, value) => { if (value !== null && value !== undefined && value !== '' && value.length <= 300) properties[name] = value; };
            add('id', element.getAttribute('id'));
            add('name', element.getAttribute('name'));
            add('type', element.getAttribute('type'));
            const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (text.length <= 50) add('text', text);
            add('class', [...element.classList].join(' '));
            for (const attribute of listed) if (attribute !== 'value' || properties.type !== 'password') add(attribute, element.getAttribute(attribute));
            result.push({ xpath: xpath(element), properties });
          }
          return result;
        }
        """;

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

    public async Task WheelAsync(string? selector, double notches, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (selector is not null)
        {
            var element = Find(selector);
            await IndicateAsync(element, "Scroll", timeout);
            // The pointer over the element (scrolled into view first), so the wheel scrolls it.
            await element.HoverAsync(new() { Timeout = Ms(timeout) });
        }
        else
        {
            // Pages opened without a fixed viewport (visible browsers) report their size themselves.
            var size = Page.ViewportSize is { } viewport
                ? [viewport.Width, viewport.Height]
                : await Page.EvaluateAsync<int[]>("() => [window.innerWidth, window.innerHeight]");
            await Page.Mouse.MoveAsync(size[0] / 2f, size[1] / 2f);
        }
        await Page.Mouse.WheelAsync(0, (float)(-notches * 100));
        // The wheel does not wait for the (smooth) scrolling; the next command must see where it ended.
        await (selector is null
            ? Page.EvaluateAsync(ScrollSettledScript, null)
            : Find(selector).EvaluateAsync(ScrollSettledScript, null, new LocatorEvaluateOptions { Timeout = Ms(timeout) }));
    }

    /// <summary>
    /// Resolves once the page and the element's scrolling ancestors stopped moving (about a second
    /// at most). Polled with timers: animation frames pause in background tabs.
    /// </summary>
    private const string ScrollSettledScript = """
        async (element) => {
          const read = () => {
            let state = `${window.scrollX},${window.scrollY}`;
            for (let node = element instanceof Element ? element : null; node; node = node.parentElement) state += `,${node.scrollTop},${node.scrollLeft}`;
            return state;
          };
          const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          await pause(50);
          let last = read(), still = 0;
          for (let i = 0; i < 60 && still < 3; i++) {
            await pause(16);
            const now = read();
            still = now === last ? still + 1 : 0;
            last = now;
          }
        }
        """;

    public async Task SendKeysAsync(string selector, IReadOnlyList<Botream.Agent.Core.Input.KeyToken> keys, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        await IndicateAsync(element, "Keys", timeout);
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
    public static string PlaywrightKey(Botream.Agent.Core.Input.KeyToken token)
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

    /// <summary>How often the items are looked at while waiting for the next page.</summary>
    private static readonly TimeSpan ExtractPoll = TimeSpan.FromMilliseconds(250);

    /// <summary>A Next button that cannot be used: disabled, aria-disabled, or marked disabled (on itself or the item around it).</summary>
    private const string NextDisabledScript = """
        element => {
          const off = (node) => !!node && (node.disabled === true || node.getAttribute('aria-disabled') === 'true'
            || node.classList.contains('disabled') || node.hasAttribute('disabled'));
          return off(element) || off(element.parentElement);
        }
        """;

    public async Task<WebExtraction> ExtractAsync(WebExtractRequest request, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var items = Locate(request.ItemSelector);
        var rows = new List<IReadOnlyList<string>>();
        try
        {
            await items.First.WaitForAsync(new() { State = WaitForSelectorState.Attached, Timeout = Ms(timeout) });
        }
        catch (TimeoutException)
        {
            return new WebExtraction(rows, 0, "no item matched the selector");
        }

        IReadOnlyList<IReadOnlyList<string>>? previous = null;
        var pages = 0;
        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var page = await ReadItemsAsync(request, timeout, cancellationToken);
            var fresh = NewRows(previous, page.Rows);
            if (previous is not null && fresh.Count == 0) return new WebExtraction(rows, pages, "the next page showed the same rows");
            pages++;
            foreach (var row in fresh)
            {
                if (request.MaxRows > 0 && rows.Count >= request.MaxRows) break;
                rows.Add(row);
            }
            if (request.MaxRows > 0 && rows.Count >= request.MaxRows) return new WebExtraction(rows, pages, $"the row limit ({request.MaxRows}) was reached");
            if (string.IsNullOrWhiteSpace(request.NextSelector)) return new WebExtraction(rows, pages, "one page");
            if (pages >= request.MaxPages) return new WebExtraction(rows, pages, $"the page limit ({request.MaxPages}) was reached");
            if (await NextButtonProblemAsync(request.NextSelector) is { } problem) return new WebExtraction(rows, pages, problem);

            await ClickAsync(request.NextSelector, WebClickKind.Single, timeout, cancellationToken);
            if (!await WaitForOtherItemsAsync(request, page.Signature, timeout, cancellationToken))
            {
                return new WebExtraction(rows, pages, "the items did not change after clicking Next");
            }
            previous = page.Rows;
        }
    }

    private sealed record ExtractedPage(IReadOnlyList<IReadOnlyList<string>> Rows, string Signature);

    /// <summary>All items of the page in one round trip; retried while the page is navigating.</summary>
    private async Task<ExtractedPage> ReadItemsAsync(WebExtractRequest request, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (true)
        {
            try
            {
                var read = await Locate(request.ItemSelector).EvaluateAllAsync<JsonElement>(WebExtractScript.Source, WebExtractScript.Arguments(request.Columns, 0));
                var rows = read.GetProperty("rows").EnumerateArray()
                    .Select(row => (IReadOnlyList<string>)row.EnumerateArray().Select(cell => cell.GetString() ?? string.Empty).ToList())
                    .ToList();
                return new ExtractedPage(rows, read.GetProperty("signature").GetString() ?? string.Empty);
            }
            catch (PlaywrightException) when (DateTime.UtcNow < deadline)
            {
                // The page is loading (its document was replaced): read again in a moment.
                await Task.Delay(ExtractPoll, cancellationToken);
            }
        }
    }

    /// <summary>Why the Next button cannot turn the page (missing, hidden, disabled), or null when it can.</summary>
    private async Task<string?> NextButtonProblemAsync(string selector)
    {
        var next = Locate(selector);
        try
        {
            if (await next.CountAsync() == 0) return "there is no Next button on the last page";
            var first = next.First;
            if (!await first.IsVisibleAsync()) return "the Next button is hidden on the last page";
            if (await first.EvaluateAsync<bool>(NextDisabledScript)) return "the Next button is disabled on the last page";
            return null;
        }
        catch (PlaywrightException exception)
        {
            return $"the Next button could not be checked ({exception.Message.Split('\n')[0]})";
        }
    }

    /// <summary>
    /// Waits until the items differ from <paramref name="signature"/> (another page loaded or the
    /// list was replaced) and then hold still for a moment; false when nothing changed in time.
    /// </summary>
    private async Task<bool> WaitForOtherItemsAsync(WebExtractRequest request, string signature, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + timeout;
        string? seen = null;
        while (DateTime.UtcNow < deadline)
        {
            await Task.Delay(ExtractPoll, cancellationToken);
            string current;
            try
            {
                current = (await Locate(request.ItemSelector).EvaluateAllAsync<JsonElement>(WebExtractScript.Source, WebExtractScript.Arguments([], 0)))
                    .GetProperty("signature").GetString() ?? string.Empty;
            }
            catch (PlaywrightException)
            {
                continue; // navigating
            }
            if (current == signature || current.StartsWith("0|", StringComparison.Ordinal))
            {
                seen = null;
                continue;
            }
            // The list changed; it counts once two looks in a row agree (pages that fill the list bit by bit).
            if (seen == current) return true;
            seen = current;
        }
        return false;
    }

    /// <summary>
    /// The rows of a page that are new: all of them, none when the page shows the same rows again,
    /// or only those after the earlier ones when a "Load more" button added rows below them.
    /// </summary>
    internal static IReadOnlyList<IReadOnlyList<string>> NewRows(IReadOnlyList<IReadOnlyList<string>>? previous, IReadOnlyList<IReadOnlyList<string>> current)
    {
        if (previous is null) return current;
        static bool Same(IReadOnlyList<string> a, IReadOnlyList<string> b) => a.SequenceEqual(b);
        var prefix = previous.Count <= current.Count && previous.Select((row, index) => Same(row, current[index])).All(equal => equal);
        if (prefix) return current.Skip(previous.Count).ToList();
        return current;
    }

    public async Task<string?> GetPropertyAsync(string selector, string property, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = Find(selector);
        var options = new LocatorEvaluateOptions { Timeout = Ms(timeout) };
        var name = property.ToLowerInvariant();
        switch (name)
        {
            case "text": return await element.InnerTextAsync(new() { Timeout = Ms(timeout) });
            case "value": return await element.EvaluateAsync<string?>("element => element.value ?? null", null, options);
            case "innerhtml": return await element.InnerHTMLAsync(new() { Timeout = Ms(timeout) });
            case "outerhtml": return await element.EvaluateAsync<string>("element => element.outerHTML", null, options);
            // States are read as they are now: a missing or hidden element is not visible (no waiting).
            case "visible": return Flag(await element.IsVisibleAsync());
            case "enabled": return Flag(await element.IsEnabledAsync(new() { Timeout = Ms(timeout) }));
            case "checked":
                return Flag(await element.EvaluateAsync<bool>(
                    "element => typeof element.checked === 'boolean' ? element.checked : element.getAttribute('aria-checked') === 'true'", null, options));
            case "tag": return await element.EvaluateAsync<string>("element => element.localName", null, options);
            case "selectedtext":
            case "selectedindex":
            case "itemcount":
            {
                var list = await element.EvaluateAsync<JsonElement>(
                    "element => element.options ? { count: element.options.length, index: element.selectedIndex, text: element.selectedIndex >= 0 ? element.options[element.selectedIndex].text.trim() : '' } : null",
                    null,
                    options);
                if (list.ValueKind != JsonValueKind.Object) throw new InvalidOperationException($"{property} needs a drop-down list (select); {selector} is not one");
                return name switch
                {
                    "itemcount" => list.GetProperty("count").GetInt32().ToString(CultureInfo.InvariantCulture),
                    // 1 = first, 0 = nothing selected.
                    "selectedindex" => (list.GetProperty("index").GetInt32() + 1).ToString(CultureInfo.InvariantCulture),
                    _ => list.GetProperty("text").GetString(),
                };
            }
            case "x":
            case "y":
            case "width":
            case "height":
            {
                await element.WaitForAsync(new() { State = WaitForSelectorState.Visible, Timeout = Ms(timeout) });
                var box = await element.BoundingBoxAsync(new() { Timeout = Ms(timeout) })
                    ?? throw new InvalidOperationException($"{selector} is not shown, so it has no position");
                var pixels = name switch { "x" => box.X, "y" => box.Y, "width" => box.Width, _ => box.Height };
                return Math.Round(pixels).ToString(CultureInfo.InvariantCulture);
            }
            default: return await element.GetAttributeAsync(property, new() { Timeout = Ms(timeout) });
        }

        static string Flag(bool value) => value ? "true" : "false";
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

    /// <summary>How long the pointer takes to reach the element before the action happens.</summary>
    private static readonly TimeSpan PointerTravel = TimeSpan.FromMilliseconds(200);

    /// <summary>
    /// Shows which element the next action works on (see <see cref="WebAutomationOptions.ShowActions"/>):
    /// a pointer glides there, the element is framed and named, and a ripple marks the spot. Drawn
    /// with the DOM and Web Animations only (no style sheet), so a page's content security policy
    /// does not block it; it never takes clicks. An element that is not there yet is waited for as
    /// the action would; other problems only cost the indicator.
    /// </summary>
    private async Task IndicateAsync(ILocator element, string label, TimeSpan timeout)
    {
        await BringBrowserToFrontAsync();
        if (!options.ShowActions || (CurrentSession()?.Headless == true && !options.ShowActionsWhenHeadless)) return;
        try
        {
            await element.EvaluateAsync(PointerScript, label, new LocatorEvaluateOptions { Timeout = Ms(timeout) });
            await Task.Delay(PointerTravel);
        }
        catch (PlaywrightException)
        {
            // A page that does not let us draw (or the element went away): the action itself tells.
        }
    }

    /// <summary>
    /// The browser window of the page an action works on, in front (restored when minimized), with
    /// the page's tab selected, so the person watching sees the step. Headless browsers have no
    /// window. The window is found by the page title (Chrome/Edge show it in the window title).
    /// </summary>
    private async Task BringBrowserToFrontAsync()
    {
        if (CurrentSession() is not { Headless: false }) return;
        try
        {
            await Page.BringToFrontAsync();
            var title = (await Page.TitleAsync()).Trim();
            if (title.Length == 0) return;
            var window = Foreground.FindTopLevel((text, className) =>
                (className.StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) || className == "MozillaWindowClass")
                && text.StartsWith(title, StringComparison.Ordinal));
            Foreground.Activate(window);
        }
        catch (PlaywrightException)
        {
            // Navigating right now: the action itself waits for the page.
        }
    }

    private const string PointerScript = """
        (element, label) => {
          const doc = element.ownerDocument;
          let rect = element.getBoundingClientRect();
          const view = doc.defaultView;
          if (rect.bottom < 0 || rect.top > view.innerHeight || rect.right < 0 || rect.left > view.innerWidth) {
            element.scrollIntoView({ block: 'center', inline: 'center' });
            rect = element.getBoundingClientRect();
          }
          const make = (tag, style) => { const node = doc.createElement(tag); Object.assign(node.style, style); return node; };
          let host = doc.getElementById('__botream_pointer');
          if (!host) {
            host = make('div', { position: 'fixed', left: '0', top: '0', width: '0', height: '0', zIndex: '2147483647', pointerEvents: 'none' });
            host.id = '__botream_pointer';
            host.dataset.x = String(Math.round(view.innerWidth / 2));
            host.dataset.y = String(Math.round(view.innerHeight / 2));
            const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('width', '22'); svg.setAttribute('height', '26'); svg.setAttribute('viewBox', '0 0 22 26');
            const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', 'M2 2 L2 21 L7 16.5 L10.5 24 L14 22.5 L10.6 15.2 L17.5 15.2 Z');
            path.setAttribute('fill', '#111827'); path.setAttribute('stroke', '#ffffff'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linejoin', 'round');
            svg.appendChild(path);
            const cursor = make('div', { position: 'fixed', left: '0', top: '0', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.35))' });
            cursor.dataset.part = 'cursor';
            cursor.appendChild(svg);
            host.appendChild(cursor);
            doc.documentElement.appendChild(host);
          }
          const cursor = host.querySelector('[data-part="cursor"]');
          const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2);
          const fromX = Number(host.dataset.x), fromY = Number(host.dataset.y);
          host.dataset.x = String(x); host.dataset.y = String(y);
          cursor.style.transform = `translate(${x - 2}px, ${y - 2}px)`;
          cursor.animate([{ transform: `translate(${fromX - 2}px, ${fromY - 2}px)` }, { transform: `translate(${x - 2}px, ${y - 2}px)` }], { duration: 180, easing: 'ease-out' });

          for (const old of host.querySelectorAll('[data-part="mark"]')) old.remove();
          const frame = make('div', { position: 'fixed', left: `${rect.left - 3}px`, top: `${rect.top - 3}px`, width: `${rect.width + 6}px`, height: `${rect.height + 6}px`,
            border: '2px solid #f59e0b', borderRadius: '4px', background: 'rgba(245, 158, 11, 0.12)', boxSizing: 'border-box' });
          const tag = make('div', { position: 'fixed', left: `${Math.max(4, rect.left - 3)}px`, top: `${rect.top > 28 ? rect.top - 26 : rect.bottom + 6}px`,
            font: '600 12px/1.4 "Segoe UI", system-ui, sans-serif', color: '#fff', background: '#f59e0b', padding: '2px 8px', borderRadius: '4px', whiteSpace: 'nowrap' });
          tag.textContent = label;
          const ripple = make('div', { position: 'fixed', left: `${x - 14}px`, top: `${y - 14}px`, width: '28px', height: '28px', borderRadius: '50%',
            border: '3px solid #f59e0b', boxSizing: 'border-box', opacity: '0' });
          for (const part of [frame, tag, ripple]) { part.dataset.part = 'mark'; host.insertBefore(part, cursor); }
          ripple.animate([{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(1.6)', opacity: 0 }], { duration: 500, delay: 170, easing: 'ease-out' });
          const fade = [{ opacity: 1 }, { opacity: 1, offset: .7 }, { opacity: 0 }];
          frame.animate(fade, { duration: 1400, fill: 'forwards' });
          tag.animate(fade, { duration: 1400, fill: 'forwards' }).onfinish = () => { frame.remove(); tag.remove(); ripple.remove(); };
        }
        """;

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
        _sessions.FindLast(entry => entry.Page == _current || entry.Browser.Contexts.ToArray().Any(context => context.Pages.ToArray().Contains(_current)));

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
        await IndicateAsync(element, "Upload", timeout);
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
        await IndicateAsync(Find(selector), "Download", timeout);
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
        foreach (var page in context.Pages.ToArray()) WatchDialogs(page);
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
