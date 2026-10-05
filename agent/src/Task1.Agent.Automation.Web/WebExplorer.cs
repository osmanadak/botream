using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Playwright;
using Task1.Agent.Core.Input;
using Task1.Agent.Core.Interfaces;

namespace Task1.Agent.Automation.Web;

public sealed class WebExplorerFactory(WebAutomationOptions options) : IWebExplorerFactory
{
    public IWebExplorer Create() => new WebExplorer(options);
}

/// <summary>
/// The browser of an AI exploration (the AI task generator): a visible browser the model drives
/// step by step. Each snapshot numbers the visible interactive elements; an action on a number
/// captures that element with the extension's own capture code (content.js in explore mode, so
/// the properties and --dompath are exactly what the recorder would produce), performs it with
/// the usual pointer indication, and returns it as a recorded step.
/// </summary>
public sealed class WebExplorer(WebAutomationOptions options) : IWebExplorer
{
    private static readonly TimeSpan ActionTimeout = TimeSpan.FromSeconds(10);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly PlaywrightWebAutomation _web = new(options);
    private readonly string _capture = RobotBrowserPicker.LoadPickerScript()
        ?? throw new InvalidOperationException("This agent was built without the element capture script (extension/dist/content.js)");

    public async Task<string> StartAsync(string url, CancellationToken cancellationToken)
    {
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
            return await ReplyAsync(null, exception.Message.Split('\n')[0]);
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
        await EnsureCaptureScriptAsync();
        var captured = await _web.Page.EvaluateAsync<JsonElement?>(CaptureScript, index);
        if (captured is not { ValueKind: JsonValueKind.Object } element) throw new InvalidOperationException($"Element {index} is not on the page any more; read the page again");
        var node = JsonNode.Parse(element.GetRawText())!.AsObject();
        var selector = (string?)node["dompath"] ?? (string?)node["selector"] ?? throw new InvalidOperationException($"Element {index} has no selector");
        node.Remove("dompath");

        var text = (string?)action["text"] ?? string.Empty;
        var step = new JsonObject { ["source"] = "web", ["at"] = Now(), ["element"] = node };
        switch (type)
        {
            case "click":
                step["action"] = "click";
                if (perform) await _web.ClickAsync(selector, WebClickKind.Single, ActionTimeout, cancellationToken);
                break;
            case "type":
                step["action"] = "settext";
                step["value"] = text;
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

    /// <summary>Waits for the page to load after an action (best effort: single-page apps never "load").</summary>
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
        await Task.Delay(300);
    }

    private async Task<string> ReplyAsync(JsonObject? step, string? error)
    {
        JsonElement snapshot;
        try
        {
            snapshot = await _web.Page.EvaluateAsync<JsonElement>(SnapshotScript);
        }
        catch (PlaywrightException exception)
        {
            // Navigating right now: try once more.
            await Task.Delay(1000);
            try
            {
                snapshot = await _web.Page.EvaluateAsync<JsonElement>(SnapshotScript);
            }
            catch (PlaywrightException)
            {
                throw new InvalidOperationException($"The page cannot be read: {exception.Message.Split('\n')[0]}");
            }
        }
        var reply = new JsonObject { ["snapshot"] = JsonNode.Parse(snapshot.GetRawText()) };
        if (step is not null) reply["step"] = step;
        if (error is not null) reply["error"] = error;
        return reply.ToJsonString(Json);
    }

    /// <summary>content.js in explore mode (once per document): it defines __task1Capture.</summary>
    private async Task EnsureCaptureScriptAsync()
    {
        if (await _web.Page.EvaluateAsync<bool>("() => typeof globalThis.__task1Capture === 'function'")) return;
        await _web.Page.EvaluateAsync($$"""
            () => {
              globalThis.__task1PickerHost = { mode: 'explore', send: () => {} };
              {{_capture}}
            }
            """);
    }

    private static double Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>The element numbered in the last snapshot, captured after the numbers are removed (they are not part of the page).</summary>
    private const string CaptureScript = """
        (index) => {
          const element = document.querySelector(`[data-robira-ix="${index}"]`);
          for (const marked of document.querySelectorAll('[data-robira-ix]')) marked.removeAttribute('data-robira-ix');
          return element ? globalThis.__task1Capture(element) : null;
        }
        """;

    /// <summary>
    /// The page for the model: address, title, the start of its visible text, and the visible
    /// interactive elements, numbered (the number is put on the element until the next action).
    /// </summary>
    private const string SnapshotScript = """
        () => {
          for (const marked of document.querySelectorAll('[data-robira-ix]')) marked.removeAttribute('data-robira-ix');
          const selector = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=option], [role=combobox], [role=textbox], [onclick], [contenteditable=true]';
          const clean = (text, max) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
          const labelOf = (element) => {
            const byId = element.id ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`) : null;
            return clean(element.getAttribute('aria-label') || element.getAttribute('placeholder') || byId?.textContent || element.closest('label')?.textContent
              || element.getAttribute('title') || element.getAttribute('alt') || element.getAttribute('name') || '', 60);
          };
          const elements = [];
          let next = 0;
          for (const element of document.querySelectorAll(selector)) {
            if (elements.length >= 250) break;
            const box = element.getBoundingClientRect();
            if (box.width < 2 || box.height < 2) continue;
            const style = getComputedStyle(element);
            if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
            next++;
            element.setAttribute('data-robira-ix', String(next));
            const tag = element.localName;
            const type = element.getAttribute('type') ?? undefined;
            const item = { n: next, tag, text: clean(element.innerText ?? element.textContent, 80) || undefined, label: labelOf(element) || undefined };
            if (type) item.type = type;
            if (element.getAttribute('role')) item.role = element.getAttribute('role');
            if ((tag === 'input' || tag === 'textarea') && type !== 'password' && element.value) item.value = clean(element.value, 60);
            if (type === 'checkbox' || type === 'radio') item.checked = element.checked;
            if (element.disabled) item.disabled = true;
            if (tag === 'a') item.href = clean(element.getAttribute('href'), 100);
            if (tag === 'select') item.options = [...element.options].slice(0, 15).map((option) => clean(option.text, 40));
            if (box.bottom < 0 || box.top > innerHeight) item.offscreen = true;
            elements.push(item);
          }
          return { url: location.href, title: document.title, text: clean(document.body?.innerText, 3000), elements };
        }
        """;
}
