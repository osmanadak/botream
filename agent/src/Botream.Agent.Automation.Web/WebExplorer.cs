using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Playwright;
using Botream.Agent.Core.Input;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Web;

public sealed class WebExplorerFactory(WebAutomationOptions options) : IWebExplorerFactory
{
    public IWebExplorer Create() => new WebExplorer(options);
}

/// <summary>
/// The browser of an AI exploration (the AI task generator): a visible browser the model drives
/// step by step. Each snapshot numbers the interactive elements a person could use now, in the
/// page, its frames and open shadow roots, with the names a person would read next to them. An
/// action on a number captures that element with the extension's own capture code (content.js
/// in explore mode, so the properties and --dompath are exactly what the recorder would produce),
/// performs it with the usual pointer indication, and returns it as a recorded step.
/// </summary>
public sealed class WebExplorer(WebAutomationOptions options) : IWebExplorer
{
    private static readonly TimeSpan ActionTimeout = TimeSpan.FromSeconds(10);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    /// <summary>Elements listed per snapshot (the visible ones first).</summary>
    private const int MaxElements = 300;
    private readonly PlaywrightWebAutomation _web = new(options);
    private readonly string _capture = RobotBrowserPicker.LoadPickerScript()
        ?? throw new InvalidOperationException("This agent was built without the element capture script (extension/dist/content.js)");

    /// <summary>Where each number of the last snapshot is: its frame (null: the page) and, inside a shadow root, its CSS path.</summary>
    private readonly Dictionary<int, (IFrame Frame, string? FrameChain)> _numbers = [];
    private bool _screenshot;

    public async Task<string> StartAsync(string url, bool screenshot, CancellationToken cancellationToken)
    {
        _screenshot = screenshot;
        await _web.OpenAsync(url, BrowserKind.Default, headless: false, cancellationToken);
        await SettleAsync();
        var step = new JsonObject { ["action"] = "open", ["source"] = "web", ["url"] = _web.Page.Url, ["at"] = Now() };
        return await ReplyAsync(step, null);
    }

    public async Task<string> ActAsync(string actionJson, CancellationToken cancellationToken)
    {
        var action = JsonNode.Parse(actionJson)?.AsObject() ?? throw new ArgumentException("No action");
        var type = (string?)action["type"] ?? string.Empty;
        var perform = action["perform"] is not JsonValue flag || flag.GetValue<bool>();
        if (action["screenshot"] is JsonValue wanted) _screenshot = wanted.GetValue<bool>();
        try
        {
            JsonObject? step = type switch
            {
                // The page again (after the person did something by hand).
                "read" => null,
                "navigate" => await NavigateAsync((string?)action["url"] ?? string.Empty, cancellationToken),
                "scroll" => await ScrollAsync(action["amount"]?.GetValue<double>() ?? -3, cancellationToken),
                "click" or "type" or "select" or "check" or "uncheck" or "press" => await OnElementAsync(type, action, perform, cancellationToken),
                _ => throw new ArgumentException($"Unknown action '{type}'"),
            };
            if (perform && step is not null) await SettleAsync();
            return await ReplyAsync(step, null);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            // The model sees what went wrong and can choose another element.
            return await ReplyAsync(null, Explain(exception.Message));
        }
        finally
        {
            _web.UseFrame(null);
        }
    }

    /// <summary>Closes the exploration browser (unlike a task's, it is not left open).</summary>
    public async ValueTask DisposeAsync()
    {
        try
        {
            await _web.CloseAsync(CancellationToken.None);
        }
        catch (Exception exception) when (exception is PlaywrightException or InvalidOperationException)
        {
            // Closed by the user already.
        }
        await _web.DisposeAsync();
    }

    /// <summary>Playwright's wording turned into what the model can act on.</summary>
    public static string Explain(string message)
    {
        // Playwright's first line says what failed; the call log below it often says why (e.g. "element is not editable").
        var error = message.Split('\n')[0].Trim();
        if (message.Contains("not editable", StringComparison.OrdinalIgnoreCase) || message.Contains("readonly", StringComparison.OrdinalIgnoreCase) || message.Contains("read-only", StringComparison.OrdinalIgnoreCase))
            return $"{error} — the field is read-only: it is filled by its picker (a calendar or a list). Click it (or the icon next to it) to open the picker, then choose there.";
        if (message.Contains("Malformed value", StringComparison.OrdinalIgnoreCase))
            return $"{error} — a date field (type=date) takes yyyy-MM-dd, a time field HH:mm, a datetime-local field yyyy-MM-ddTHH:mm.";
        if (message.Contains("intercepts pointer events", StringComparison.OrdinalIgnoreCase))
            return $"{error} — another element covers it (an open menu, dialog or overlay). Close or use that first.";
        if (message.Contains("not a <select>", StringComparison.OrdinalIgnoreCase))
            return $"{error} — it is not a real list: click it to open it, then click the option in the list that appears.";
        return error;
    }

    private async Task<JsonObject> NavigateAsync(string url, CancellationToken cancellationToken)
    {
        await _web.NavigateAsync(url, TimeSpan.FromSeconds(30), cancellationToken);
        return new JsonObject { ["action"] = "navigate", ["source"] = "web", ["url"] = _web.Page.Url, ["at"] = Now() };
    }

    private async Task<JsonObject> ScrollAsync(double amount, CancellationToken cancellationToken)
    {
        await _web.WheelAsync(null, amount, ActionTimeout, cancellationToken);
        return new JsonObject { ["action"] = "scroll", ["source"] = "web", ["amount"] = amount, ["at"] = Now() };
    }

    private async Task<JsonObject> OnElementAsync(string type, JsonObject action, bool perform, CancellationToken cancellationToken)
    {
        var index = action["element"]?.GetValue<int>() ?? throw new ArgumentException($"{type} needs an element number");
        if (!_numbers.TryGetValue(index, out var place) || place.Frame.IsDetached) throw new InvalidOperationException($"Element {index} is not on the page any more; read the page again");
        await EnsureCaptureScriptAsync(place.Frame);
        var captured = await place.Frame.EvaluateAsync<JsonElement?>(CaptureScript, index);
        if (captured is not { ValueKind: JsonValueKind.Object } element) throw new InvalidOperationException($"Element {index} is not on the page any more; read the page again");
        var node = JsonNode.Parse(element.GetRawText())!.AsObject();
        // Inside a shadow root an XPath cannot reach it: the CSS path (which Playwright follows into shadow roots) is the selector.
        if ((string?)node["shadowCss"] is { } shadowCss)
        {
            node["selector"] = shadowCss;
            node["css"] = shadowCss;
            node.Remove("properties");
            node.Remove("candidates");
            node.Remove("dompath");
        }
        node.Remove("shadowCss");
        var selector = (string?)node["dompath"] ?? (string?)node["selector"] ?? throw new InvalidOperationException($"Element {index} has no selector");
        node.Remove("dompath");

        _web.UseFrame(place.FrameChain);
        var text = (string?)action["text"] ?? string.Empty;
        var step = new JsonObject { ["source"] = "web", ["at"] = Now(), ["element"] = node };
        if (place.FrameChain is not null) step["frame"] = place.FrameChain;
        if ((string?)action["computed"] is { Length: > 0 } computed) step["valueRule"] = computed.Length > 300 ? computed[..300] : computed;
        switch (type)
        {
            case "click":
                step["action"] = "click";
                if (perform) await _web.ClickAsync(selector, WebClickKind.Single, ActionTimeout, cancellationToken);
                break;
            case "type":
                step["action"] = "settext";
                step["value"] = text;
                // Playwright would wait the whole timeout for a read-only field to become editable.
                if (perform && await place.Frame.EvaluateAsync<bool>(ReadOnlyScript, index)) throw new InvalidOperationException($"Element {index} is not editable (read-only)");
                if (perform) await _web.TypeAsync(selector, text, ActionTimeout, cancellationToken);
                break;
            case "select":
                var option = (string?)action["option"] ?? text;
                step["action"] = "select";
                step["value"] = option;
                if (perform) await _web.SelectAsync(selector, option, ActionTimeout, cancellationToken);
                break;
            case "check":
            case "uncheck":
                step["action"] = type;
                if (perform) await _web.SetCheckedAsync(selector, type == "check", ActionTimeout, cancellationToken);
                break;
            case "press":
                var keys = (string?)action["keys"] ?? "[ENTER]";
                step["action"] = "keys";
                step["keys"] = keys;
                if (perform) await _web.SendKeysAsync(selector, KeySequence.Parse(keys), ActionTimeout, cancellationToken);
                break;
        }
        return step;
    }

    /// <summary>
    /// Waits until the page has loaded and stopped changing after an action: menus, lists and
    /// dialogs often open with an animation, and single-page apps fetch data after a click.
    /// </summary>
    private async Task SettleAsync()
    {
        try
        {
            await _web.Page.WaitForLoadStateAsync(LoadState.DOMContentLoaded, new() { Timeout = 10_000 });
            await _web.Page.WaitForLoadStateAsync(LoadState.NetworkIdle, new() { Timeout = 3_000 });
        }
        catch (TimeoutException)
        {
            // Still loading or polling: read it as it is.
        }
        try
        {
            await _web.Page.EvaluateAsync(QuietScript);
        }
        catch (PlaywrightException)
        {
            // Navigating right now: the snapshot retries.
            await Task.Delay(500);
        }
    }

    private async Task<string> ReplyAsync(JsonObject? step, string? error)
    {
        JsonObject snapshot;
        try
        {
            snapshot = await SnapshotAsync();
        }
        catch (PlaywrightException exception)
        {
            // Navigating right now: try once more.
            await Task.Delay(1000);
            try
            {
                snapshot = await SnapshotAsync();
            }
            catch (PlaywrightException)
            {
                throw new InvalidOperationException($"The page cannot be read: {exception.Message.Split('\n')[0]}");
            }
        }
        var reply = new JsonObject();
        if (_screenshot && await ScreenshotAsync(snapshot) is { } picture) reply["screenshot"] = picture;
        // The boxes were only for the numbers on the picture.
        foreach (var element in snapshot["elements"]!.AsArray()) element!.AsObject().Remove("box");
        reply["snapshot"] = snapshot;
        if (step is not null) reply["step"] = step;
        if (error is not null) reply["error"] = error;
        return reply.ToJsonString(Json);
    }

    /// <summary>The page and every visible frame in it, numbered in one sequence (the page's visible elements first).</summary>
    private async Task<JsonObject> SnapshotAsync()
    {
        _numbers.Clear();
        var page = _web.Page;
        var main = await ReadFrameAsync(page.MainFrame, null, true);
        var found = new List<Found>();
        Collect(main, page.MainFrame, null, 0, 0, found);

        foreach (var frame in page.Frames)
        {
            if (frame == page.MainFrame || frame.IsDetached || found.Count >= MaxElements) continue;
            try
            {
                var located = await LocateFrameAsync(frame);
                if (located is null) continue;
                var (chain, name, x, y) = located.Value;
                var part = await ReadFrameAsync(frame, name, false);
                Collect(part, frame, chain, x, y, found);
                if ((string?)part["text"] is { Length: > 0 } frameText) main["text"] = $"{main["text"]}\n[frame {name}] {frameText}";
                // A dialog open in the frame is what the person deals with next.
                if ((string?)part["dialog"] is { Length: > 0 } frameDialog && main["dialog"] is null) main["dialog"] = frameDialog;
            }
            catch (PlaywrightException)
            {
                // A frame that navigates or closes right now: left out of this snapshot.
            }
        }

        // Visible elements first, so the cap keeps what a person sees; then number them.
        var numbered = new JsonArray();
        var number = 0;
        foreach (var entry in found.OrderBy(entry => entry.Item["offscreen"] is null ? 0 : 1).Take(MaxElements))
        {
            entry.Item["n"] = ++number;
            entry.Number = number;
            _numbers[number] = (entry.Frame, entry.Chain);
            numbered.Add(entry.Item);
        }
        foreach (var group in found.Where(entry => entry.Number > 0).GroupBy(entry => entry.Frame))
            await group.Key.EvaluateAsync(RenumberScript, group.Select(entry => new[] { entry.Local, entry.Number }).ToArray());
        main["elements"] = numbered;
        return main;
    }

    private static async Task<JsonObject> ReadFrameAsync(IFrame frame, string? name, bool isPage) =>
        JsonNode.Parse((await frame.EvaluateAsync<JsonElement>(SnapshotScript, new { frame = name, page = isPage })).GetRawText())!.AsObject();

    /// <summary>An element of a frame's snapshot before the whole page is numbered.</summary>
    private sealed class Found(JsonObject item, IFrame frame, string? chain, int local)
    {
        public JsonObject Item { get; } = item;
        public IFrame Frame { get; } = frame;
        public string? Chain { get; } = chain;
        public int Local { get; } = local;
        public int Number { get; set; }
    }

    /// <summary>The frame's elements, with their boxes moved to where the frame is on the page.</summary>
    private static void Collect(JsonObject part, IFrame frame, string? chain, double x, double y, List<Found> into)
    {
        var elements = part["elements"]?.AsArray() ?? [];
        foreach (var node in elements.ToList())
        {
            var element = node!.AsObject();
            elements.Remove(element);
            if (element["box"] is JsonArray box && (x != 0 || y != 0))
                element["box"] = new JsonArray(box[0]!.GetValue<double>() + x, box[1]!.GetValue<double>() + y, box[2]!.GetValue<double>(), box[3]!.GetValue<double>());
            into.Add(new Found(element, frame, chain, (int)element["n"]!));
        }
    }

    /// <summary>
    /// A frame's selector chain from the page (<c>#outer &gt;&gt; iframe[name="inner"]</c>, as --frame takes it),
    /// a short name for the model, and where it is on the screen; null for frames nobody can see.
    /// </summary>
    private static async Task<(string Chain, string Name, double X, double Y)?> LocateFrameAsync(IFrame frame)
    {
        var parts = new List<string>();
        string? name = null;
        double x = 0, y = 0;
        var first = true;
        for (var current = frame; current.ParentFrame is not null; current = current.ParentFrame)
        {
            var element = await current.FrameElementAsync();
            var box = await element.BoundingBoxAsync();
            if (box is null || box.Width < 20 || box.Height < 20) return null;
            if (first)
            {
                x = box.X;
                y = box.Y;
                first = false;
            }
            var located = await element.EvaluateAsync<JsonElement>(FrameSelectorScript);
            parts.Insert(0, located.GetProperty("selector").GetString()!);
            name ??= located.GetProperty("name").GetString();
        }
        return parts.Count == 0 ? null : (string.Join(" >> ", parts), name ?? parts[^1], x, y);
    }

    /// <summary>A JPEG of the window with each visible element's number drawn on it (for models that read images).</summary>
    private async Task<string?> ScreenshotAsync(JsonObject snapshot)
    {
        var marks = new List<Mark>();
        foreach (var node in snapshot["elements"]!.AsArray())
        {
            var element = node!.AsObject();
            if (element["offscreen"] is not null || element["box"] is not JsonArray box) continue;
            marks.Add(new Mark((int)element["n"]!, box.Select(value => value!.GetValue<double>()).ToArray()));
        }
        try
        {
            await _web.Page.EvaluateAsync(MarksScript, marks);
            var bytes = await _web.Page.ScreenshotAsync(new() { Type = ScreenshotType.Jpeg, Quality = 60 });
            return Convert.ToBase64String(bytes);
        }
        catch (PlaywrightException)
        {
            return null;
        }
        finally
        {
            try
            {
                await _web.Page.EvaluateAsync("() => document.getElementById('__botream_marks')?.remove()");
            }
            catch (PlaywrightException)
            {
                // The page changed meanwhile: the marks went with it.
            }
        }
    }

    /// <summary>A number drawn on the screenshot at an element's box (x, y, width, height); lower-case for the script.</summary>
    private sealed class Mark(int n, double[] box)
    {
#pragma warning disable IDE1006 // The script reads these names.
        public int n { get; } = n;
        public double[] box { get; } = box;
#pragma warning restore IDE1006
    }

    /// <summary>content.js in explore mode (once per document): it defines __botreamCapture.</summary>
    private async Task EnsureCaptureScriptAsync(IFrame frame)
    {
        if (await frame.EvaluateAsync<bool>("() => typeof globalThis.__botreamCapture === 'function'")) return;
        await frame.EvaluateAsync($$"""
            () => {
              globalThis.__botreamPickerHost = { mode: 'explore', send: () => {} };
              {{_capture}}
            }
            """);
    }

    private static double Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>The element numbered in the last snapshot, captured as the recorder would (plus its CSS path inside a shadow root).</summary>
    private const string CaptureScript = """
        (index) => {
          const entry = globalThis.__botreamExplore?.get(index);
          if (!entry || !entry.element.isConnected) return null;
          const captured = globalThis.__botreamCapture(entry.element);
          if (captured && entry.shadowCss) captured.shadowCss = entry.shadowCss;
          return captured;
        }
        """;

    private const string ReadOnlyScript = """
        (index) => {
          const element = globalThis.__botreamExplore?.get(index)?.element;
          return Boolean(element && (element.readOnly || element.disabled || element.getAttribute('aria-readonly') === 'true'));
        }
        """;

    /// <summary>The frame's own numbers ([local, number] pairs) become the snapshot's numbers.</summary>
    private const string RenumberScript = """
        (pairs) => {
          const pending = globalThis.__botreamPending ?? new Map();
          globalThis.__botreamExplore = new Map(pairs.filter(([local]) => pending.has(local)).map(([local, number]) => [number, pending.get(local)]));
        }
        """;

    /// <summary>How the page names an iframe element (for --frame), and a name for the model.</summary>
    private const string FrameSelectorScript = """
        (frame) => {
          const tag = frame.localName;
          const unique = (selector) => { try { return frame.ownerDocument.querySelectorAll(selector).length === 1; } catch { return false; } };
          const name = frame.getAttribute('title') || frame.getAttribute('name') || frame.id || (frame.getAttribute('src') ?? '').split('?')[0].split('/').pop() || tag;
          let selector;
          if (frame.id && unique(`#${CSS.escape(frame.id)}`)) selector = `#${CSS.escape(frame.id)}`;
          else if (frame.getAttribute('name') && unique(`${tag}[name="${frame.getAttribute('name')}"]`)) selector = `${tag}[name="${frame.getAttribute('name')}"]`;
          else if (frame.getAttribute('title') && unique(`${tag}[title="${frame.getAttribute('title')}"]`)) selector = `${tag}[title="${frame.getAttribute('title')}"]`;
          else {
            const all = [...frame.ownerDocument.querySelectorAll('iframe, frame')];
            selector = `(//iframe | //frame)[${all.indexOf(frame) + 1}]`;
          }
          return { selector, name: name.slice(0, 40) };
        }
        """;

    /// <summary>Resolves when the page has not changed for 400 ms and its animations ended (at most about 3 s).</summary>
    private const string QuietScript = """
        () => new Promise((resolve) => {
          let quiet;
          const settle = () => {
            observer.disconnect();
            clearTimeout(quiet);
            clearTimeout(limit);
            const running = (document.getAnimations?.() ?? []).filter((animation) => animation.playState === 'running' && animation.effect?.getTiming?.().iterations !== Infinity);
            Promise.race([Promise.all(running.map((animation) => animation.finished.catch(() => undefined))), new Promise((done) => setTimeout(done, 800))]).then(() => resolve());
          };
          const observer = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(settle, 400); });
          observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          quiet = setTimeout(settle, 400);
          const limit = setTimeout(settle, 2500);
        })
        """;

    /// <summary>Numbered boxes over the elements, for the screenshot (removed right after).</summary>
    private const string MarksScript = """
        (marks) => {
          document.getElementById('__botream_marks')?.remove();
          const layer = document.createElement('div');
          layer.id = '__botream_marks';
          layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
          const colors = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2'];
          for (const { n, box: [x, y, w, h] } of marks) {
            const color = colors[n % colors.length];
            const frame = document.createElement('div');
            frame.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${w}px;height:${h}px;outline:2px solid ${color};outline-offset:-1px`;
            const tag = document.createElement('div');
            tag.textContent = String(n);
            tag.style.cssText = `position:fixed;left:${Math.max(0, x - 2)}px;top:${Math.max(0, y - 14)}px;background:${color};color:#fff;font:bold 11px/13px Arial,sans-serif;padding:0 3px;border-radius:3px`;
            layer.append(frame, tag);
          }
          document.documentElement.append(layer);
        }
        """;

    /// <summary>
    /// The page (or a frame) for the model: what a person can use now, numbered, with the names a
    /// person reads next to each field. Elements hidden in closed menus, behind an open dialog or
    /// pushed off the side are left out; those above or below the visible area are marked.
    /// </summary>
    private const string SnapshotScript = """
        ({ frame: frameName, page }) => {
          const clean = (text, max) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
          const textOf = (node, max = 80) => clean(node?.innerText ?? node?.textContent, max);
          const INTERACTIVE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=radio], [role=switch], [role=option], [role=combobox], [role=textbox], [role=searchbox], [role=spinbutton], [role=treeitem], [role=slider], [onclick], [contenteditable=""], [contenteditable=true], [tabindex]:not([tabindex="-1"]), [aria-haspopup]:not([aria-haspopup=false]), [aria-expanded]';
          const FIELD = 'input, select, textarea, [role=combobox], [role=textbox], [role=searchbox], [role=spinbutton], [contenteditable=""], [contenteditable=true]';

          // Every root: the document and the open shadow roots inside it.
          const roots = [document];
          for (let i = 0; i < roots.length; i++) for (const element of roots[i].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);

          const candidates = new Set();
          for (const root of roots) {
            for (const element of root.querySelectorAll(INTERACTIVE)) candidates.add(element);
            // Clickable by script (frameworks attach handlers, not onclick): the outermost element with a hand cursor.
            for (const element of root.querySelectorAll('div, span, li, td, i, img, svg, p, label, h1, h2, h3, h4, h5, h6')) {
              if (candidates.has(element) || element.closest(INTERACTIVE)) continue;
              if (getComputedStyle(element).cursor !== 'pointer') continue;
              const parent = element.parentElement;
              if (parent && getComputedStyle(parent).cursor === 'pointer') continue;
              candidates.add(element);
            }
          }

          const modal = [...document.querySelectorAll('dialog[open], [aria-modal=true], [role=dialog], [role=alertdialog]')]
            .filter((element) => { const box = element.getBoundingClientRect(); return box.width > 50 && box.height > 50 && getComputedStyle(element).visibility !== 'hidden'; })
            .pop() ?? null;

          const shown = (element, box) => {
            if (box.width < 2 || box.height < 2) return false;
            if (element.closest('[aria-hidden=true], [inert]')) return false;
            const toggle = element.matches('input[type=checkbox], input[type=radio]');
            if (element.checkVisibility) return element.checkVisibility({ checkOpacity: !toggle, checkVisibilityCSS: true });
            const style = getComputedStyle(element);
            return style.visibility !== 'hidden' && style.display !== 'none' && (toggle || Number(style.opacity) !== 0);
          };

          // The name a person reads for a field: its label, or the text written before it.
          const ownName = (element) => {
            const root = element.getRootNode();
            const ids = element.getAttribute('aria-labelledby');
            if (ids) {
              const text = ids.split(/\s+/).map((id) => root.getElementById?.(id) ?? document.getElementById(id)).filter(Boolean).map((node) => textOf(node, 60)).join(' ');
              if (text) return clean(text, 80);
            }
            if (element.getAttribute('aria-label')) return clean(element.getAttribute('aria-label'), 80);
            if (element.labels?.length) return clean([...element.labels].map((label) => textOf(label, 60)).join(' '), 80);
            return '';
          };
          const nearbyName = (element) => {
            const cell = element.closest('td, th, [role=gridcell], [role=cell]');
            if (cell) {
              for (let previous = cell.previousElementSibling; previous; previous = previous.previousElementSibling) {
                const text = textOf(previous, 60);
                if (text) return text;
              }
            }
            let node = element;
            for (let depth = 0; depth < 4 && node; depth++) {
              for (let previous = node.previousElementSibling; previous; previous = previous.previousElementSibling) {
                if (previous.matches(FIELD) || previous.querySelector(FIELD)) break;
                const text = textOf(previous, 60);
                if (text) return text;
              }
              node = node.parentElement;
              // Left the field's own wrapper: what comes before belongs to other fields.
              if (!node || node.querySelectorAll(FIELD).length > 1) break;
            }
            const legend = element.closest('fieldset')?.querySelector('legend');
            return legend ? textOf(legend, 60) : '';
          };
          // Controls built from divs (a drop-down showing "Select…") are named by the cell before theirs, like fields.
          const cellName = (element) => {
            const cell = element.closest('td, th, [role=gridcell], [role=cell]');
            if (!cell || element.closest('a, button')) return '';
            for (let previous = cell.previousElementSibling; previous; previous = previous.previousElementSibling) {
              if (previous.querySelector(FIELD)) return '';
              const text = textOf(previous, 60);
              if (text) return text;
            }
            return '';
          };
          const contextOf = (element) => {
            const dialog = element.closest('dialog, [role=dialog], [role=alertdialog], [aria-modal=true]');
            if (dialog) return `dialog ${clean(dialog.getAttribute('aria-label') || textOf(dialog.querySelector('h1, h2, h3, h4, [class*=title i]'), 40), 40)}`.trim();
            const region = element.closest('nav, [role=navigation], [role=menu], [role=menubar], [role=listbox], [role=tablist], [role=tree], header, footer, aside, form, fieldset, section');
            if (!region) return undefined;
            const kind = region.getAttribute('role') ?? region.localName;
            const title = region.getAttribute('aria-label') || (region.localName === 'fieldset' ? textOf(region.querySelector('legend'), 40) : textOf(region.querySelector('h1, h2, h3, h4, h5, legend'), 40));
            return clean(`${kind}${title ? ` "${title}"` : ''}`, 60);
          };

          // Inside a shadow root: a CSS path, which Playwright follows into shadow roots (XPath cannot).
          const cssPath = (element) => {
            const parts = [];
            for (let node = element; node && node.nodeType === 1; ) {
              const root = node.getRootNode();
              if (node.id && root.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
                parts.unshift(`#${CSS.escape(node.id)}`);
              } else {
                const same = node.parentElement ? [...node.parentElement.children].filter((child) => child.localName === node.localName) : [];
                parts.unshift(same.length > 1 ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName);
              }
              node = node.parentElement ?? root.host ?? null;
            }
            return parts.join(' > ');
          };

          const items = [];
          const pending = new Map();
          let local = 0;
          for (const element of candidates) {
            const box = element.getBoundingClientRect();
            if (!shown(element, box)) continue;
            // Pushed off to a side (a closed drawer menu): a person cannot see or reach it.
            if (box.right <= 0 || box.left >= innerWidth) continue;
            // Behind an open dialog: only the dialog can be used.
            if (modal && !modal.contains(element) && !(element.getRootNode().host && modal.contains(element.getRootNode().host))) continue;
            const offscreen = box.bottom <= 0 || box.top >= innerHeight;
            let covered = false;
            if (!offscreen) {
              const root = element.getRootNode();
              const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
              const y = Math.min(Math.max(box.top + box.height / 2, 0), innerHeight - 1);
              const hit = (root.elementFromPoint ? root.elementFromPoint(x, y) : document.elementFromPoint(x, y));
              covered = Boolean(hit && hit !== element && !element.contains(hit) && !hit.contains(element) && hit.closest('label')?.control !== element);
            }

            const tag = element.localName;
            const type = element.getAttribute('type')?.toLowerCase() ?? undefined;
            const role = element.getAttribute('role') ?? undefined;
            const isField = element.matches(FIELD);
            const text = isField && tag !== 'select' ? '' : textOf(element, 80);
            const label = clean(
              ownName(element) || (isField ? nearbyName(element) : tag !== 'a' && tag !== 'button' ? cellName(element) : '') || element.getAttribute('title') || element.getAttribute('alt') || (isField ? element.getAttribute('name') : '') || '',
              80,
            );
            local++;
            const item = { n: local, tag };
            if (type) item.type = type;
            if (role) item.role = role;
            if (text) item.text = text;
            if (label && label !== text) item.label = label;
            if (element.getAttribute('placeholder')) item.placeholder = clean(element.getAttribute('placeholder'), 40);
            if ((tag === 'input' || tag === 'textarea') && type !== 'password' && element.value) item.value = clean(element.value, 60);
            if (element.isContentEditable && !text && element.innerText) item.value = clean(element.innerText, 60);
            if (type === 'checkbox' || type === 'radio') item.checked = element.checked;
            else if (element.getAttribute('aria-checked')) item.checked = element.getAttribute('aria-checked') === 'true';
            if (element.getAttribute('aria-selected') === 'true') item.selected = true;
            if (element.disabled || element.getAttribute('aria-disabled') === 'true') item.disabled = true;
            if (element.readOnly) item.readonly = true;
            if (element.required || element.getAttribute('aria-required') === 'true') item.required = true;
            const expanded = element.getAttribute('aria-expanded');
            if (expanded) item.expanded = expanded === 'true';
            const popup = element.getAttribute('aria-haspopup');
            if (popup && popup !== 'false') item.popup = popup === 'true' ? 'menu' : popup;
            if (type === 'date') item.format = 'yyyy-MM-dd';
            else if (type === 'datetime-local') item.format = 'yyyy-MM-ddTHH:mm';
            else if (type === 'time') item.format = 'HH:mm';
            if (element.getAttribute('min')) item.min = element.getAttribute('min');
            if (element.getAttribute('max')) item.max = element.getAttribute('max');
            if (tag === 'a') item.href = clean(element.getAttribute('href'), 100);
            if (tag === 'select') {
              item.options = [...element.options].slice(0, 40).map((option) => clean(option.text, 40));
              if (element.options.length > 40) item.optionCount = element.options.length;
              if (element.selectedIndex >= 0) item.value = clean(element.options[element.selectedIndex]?.text, 40);
            }
            const context = contextOf(element);
            if (context) item.context = context;
            if (frameName) item.frame = frameName;
            if (offscreen) item.offscreen = true;
            if (covered) item.covered = true;
            item.box = [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)];
            pending.set(local, { element, shadowCss: element.getRootNode() !== document ? cssPath(element) : null });
            if (element.getRootNode() !== document) item.shadow = true;
            items.push(item);
          }
          globalThis.__botreamPending = pending;

          const main = modal ?? document.querySelector('main, [role=main]') ?? document.body;
          const result = { url: location.href, title: document.title, text: clean(main?.innerText ?? document.body?.innerText, 2500), elements: items };
          if (modal) result.dialog = clean(modal.getAttribute('aria-label') || textOf(modal.querySelector('h1, h2, h3, h4, [class*=title i]'), 60), 60) || 'a dialog';
          if (page) {
            const now = new Date();
            const pad = (value) => String(value).padStart(2, '0');
            result.today = {
              date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
              time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
              weekday: now.toLocaleDateString('en-US', { weekday: 'long' }),
              locale: navigator.language,
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              localDate: now.toLocaleDateString(navigator.language),
            };
          }
          return result;
        }
        """;
}
