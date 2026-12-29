using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using Microsoft.Playwright;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Web;

/// <summary>
/// Shows the extension's element picker (content.js, embedded at build time) in the browsers
/// tasks opened through <see cref="DetachedChromium"/>. Each capture connects to them over the
/// DevTools protocol, exposes a binding the picker reports through, injects the picker into the
/// open pages and, as an init script, into every page loaded or opened during the capture.
/// Script evaluation over DevTools is not subject to the pages' Content Security Policy.
/// </summary>
public sealed class RobotBrowserPicker(ILogger<RobotBrowserPicker> logger) : IRobotBrowserPicker, IAsyncDisposable
{
    private const string PickerResource = "Botream.Agent.Automation.Web.picker.js";
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(5);
    /// <summary>Gives the page a moment to repaint without the picker's highlight before the screenshot.</summary>
    private static readonly TimeSpan RepaintDelay = TimeSpan.FromMilliseconds(150);
    private static readonly Lazy<string?> PickerScript = new(LoadPickerScript);

    private readonly SemaphoreSlim _gate = new(1, 1);
    private IPlaywright? _playwright;
    private Session? _session;

    public bool HasOpenBrowsers => PickerScript.Value is not null && DetachedChromium.RunningPorts().Count > 0;

    public async Task<RobotPickStart> StartAsync(string? url, bool focus, bool focusAny, Action<RobotPick> onPicked, CancellationToken cancellationToken)
    {
        await StopAsync();
        if (PickerScript.Value is not { } picker) return RobotPickStart.None;
        var ports = DetachedChromium.RunningPorts();
        if (ports.Count == 0) return RobotPickStart.None;

        await _gate.WaitAsync(cancellationToken);
        try
        {
            _playwright ??= await Playwright.CreateAsync();
            var session = new Session(onPicked, logger);
            _session = session;
            foreach (var port in ports)
            {
                try
                {
                    var browser = await _playwright.Chromium.ConnectOverCDPAsync($"http://127.0.0.1:{port}", new() { Timeout = (float)ConnectTimeout.TotalMilliseconds });
                    session.Browsers.Add(browser);
                    foreach (var context in browser.Contexts) await session.ArmAsync(context, picker);
                }
                catch (PlaywrightException exception)
                {
                    logger.LogWarning(exception, "Could not show the element picker in the browser on port {Port}", port);
                }
            }
            if (session.ArmedPages == 0) return new RobotPickStart(session.Browsers.Count > 0, null);
            var title = focus ? await session.FocusAsync(url, focusAny) : null;
            return new RobotPickStart(true, title);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task StopAsync()
    {
        await _gate.WaitAsync();
        try
        {
            if (Interlocked.Exchange(ref _session, null) is { } session) await session.DisposeAsync();
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<WebExtractPreviewResult?> PreviewExtractAsync(string? url, string itemSelector, IReadOnlyList<WebExtractColumn> columns, int maxRows, CancellationToken cancellationToken)
    {
        var ports = DetachedChromium.RunningPorts();
        if (ports.Count == 0) return null;
        await _gate.WaitAsync(cancellationToken);
        var browsers = new List<IBrowser>();
        try
        {
            _playwright ??= await Playwright.CreateAsync();
            var pages = new List<IPage>();
            foreach (var port in ports)
            {
                try
                {
                    var browser = await _playwright.Chromium.ConnectOverCDPAsync($"http://127.0.0.1:{port}", new() { Timeout = (float)ConnectTimeout.TotalMilliseconds });
                    browsers.Add(browser);
                    pages.AddRange(browser.Contexts.SelectMany(context => context.Pages).Where(page => !page.IsClosed && IsPickable(page)));
                }
                catch (PlaywrightException exception)
                {
                    logger.LogWarning(exception, "Could not reach the browser on port {Port} for the extraction preview", port);
                }
            }
            var target = url is null ? pages.LastOrDefault() : pages.LastOrDefault(page => page.Url == url) ?? pages.LastOrDefault(page => Session.SameOriginOf(page.Url, url));
            if (target is null) return null;
            var read = await target.Locator(WebExtractScript.Selector(itemSelector)).EvaluateAllAsync<JsonElement>(WebExtractScript.Source, WebExtractScript.Arguments(columns, maxRows));
            var rows = read.GetProperty("rows").EnumerateArray()
                .Select(row => (IReadOnlyList<string>)row.EnumerateArray().Select(cell => cell.GetString() ?? string.Empty).ToList())
                .ToList();
            return new WebExtractPreviewResult(read.GetProperty("count").GetInt32(), rows, target.Url, await target.TitleAsync());
        }
        finally
        {
            // For DevTools connections this only disconnects; the browsers stay open.
            foreach (var browser in browsers)
            {
                try
                {
                    await browser.CloseAsync();
                }
                catch (PlaywrightException)
                {
                    // Already gone.
                }
            }
            _gate.Release();
        }
    }

    public async ValueTask DisposeAsync()
    {
        await StopAsync();
        _playwright?.Dispose();
        _gate.Dispose();
    }

    /// <summary>
    /// content.js, run in the top frame only and after the document exists (init scripts run
    /// before it is parsed), with the host it reports through (see extension/src/content/index.ts).
    /// </summary>
    private static string InjectionScript(string picker, string binding) => $$"""
        (() => {
          if (window.top !== window) return;
          const run = () => {
            globalThis.__botreamPickerHost = { send: (message) => globalThis[{{JsonSerializer.Serialize(binding)}}](JSON.stringify(message)) };
            {{picker}}
          };
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
          else run();
        })();
        """;

    internal static string? LoadPickerScript()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(PickerResource);
        if (stream is null) return null; // built without extension/dist/content.js
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private static bool IsPickable(IPage page) =>
        page.Url.StartsWith("http:", StringComparison.OrdinalIgnoreCase)
        || page.Url.StartsWith("https:", StringComparison.OrdinalIgnoreCase)
        || page.Url.StartsWith("file:", StringComparison.OrdinalIgnoreCase);

    /// <summary>One capture: the DevTools connections and the pages showing the picker.</summary>
    private sealed class Session(Action<RobotPick> onPicked, ILogger logger) : IAsyncDisposable
    {
        /// <summary>Unique per capture: bindings of earlier connections may linger in open documents.</summary>
        private readonly string _binding = $"__botreamPickerSend_{Guid.NewGuid():N}";
        private readonly List<IPage> _pages = [];
        private int _finished;

        public List<IBrowser> Browsers { get; } = [];

        public int ArmedPages => Pages().Count;

        /// <summary>A snapshot: new pages are added from Playwright's event thread.</summary>
        private List<IPage> Pages()
        {
            lock (_pages) return [.. _pages];
        }

        private void Add(IPage page)
        {
            lock (_pages) _pages.Add(page);
        }

        public async Task ArmAsync(IBrowserContext context, string picker)
        {
            // Called by Playwright while the page waits for the answer: handle the message elsewhere.
            await context.ExposeBindingAsync<string>(_binding, (source, json) => _ = Task.Run(() => HandleAsync(source.Page, json)));
            var script = InjectionScript(picker, _binding);
            await context.AddInitScriptAsync(script);
            foreach (var page in context.Pages)
            {
                try
                {
                    await page.EvaluateAsync(script);
                    Add(page);
                }
                catch (PlaywrightException)
                {
                    // Closing, or a page scripts cannot run in.
                }
            }
            context.Page += (_, page) => Add(page);
        }

        /// <summary>Brings the page to pick in to the front and returns its title.</summary>
        public async Task<string?> FocusAsync(string? url, bool focusAny)
        {
            var pages = Pages().Where(page => !page.IsClosed && IsPickable(page)).ToList();
            var target = url is null ? null : pages.LastOrDefault(page => page.Url == url) ?? pages.LastOrDefault(page => SameOrigin(page.Url, url));
            if (target is null && focusAny) target = pages.LastOrDefault();
            if (target is null) return null;
            try
            {
                await target.BringToFrontAsync();
                return await target.TitleAsync();
            }
            catch (PlaywrightException)
            {
                return null;
            }
        }

        public static bool SameOriginOf(string a, string b) => SameOrigin(a, b);

        private static bool SameOrigin(string a, string b) =>
            Uri.TryCreate(a, UriKind.Absolute, out var first) && Uri.TryCreate(b, UriKind.Absolute, out var second)
            && Uri.Compare(first, second, UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;

        private async Task HandleAsync(IPage page, string json)
        {
            if (Volatile.Read(ref _finished) != 0) return;
            JsonObject? message;
            try
            {
                message = JsonNode.Parse(json) as JsonObject;
            }
            catch (JsonException)
            {
                return;
            }
            switch (message?["type"]?.GetValue<string>())
            {
                case "picker:cancel":
                    Finish(new RobotPick("cancelled", null, "Cancelled in the browser"));
                    break;
                case "picker:result" when message["element"] is JsonObject element:
                    if (message["geometry"] is JsonObject geometry && await ScreenshotAsync(page, geometry) is { } screenshot) element["screenshot"] = screenshot;
                    Finish(new RobotPick("captured", JsonSerializer.Deserialize<JsonElement>(element.ToJsonString()), null));
                    break;
            }
        }

        private void Finish(RobotPick pick)
        {
            if (Interlocked.Exchange(ref _finished, 1) == 0) onPicked(pick);
        }

        /// <summary>The visible page with the picked element's position, as the extension sends it.</summary>
        private async Task<JsonObject?> ScreenshotAsync(IPage page, JsonObject geometry)
        {
            try
            {
                var width = Math.Max(1, (int)Math.Round(Number(geometry["viewport"]?["width"])));
                var height = Math.Max(1, (int)Math.Round(Number(geometry["viewport"]?["height"])));
                await Task.Delay(RepaintDelay);
                // CSS scale: image pixels are the CSS pixels the geometry is in.
                var jpeg = await page.ScreenshotAsync(new() { Type = ScreenshotType.Jpeg, Quality = 75, Scale = ScreenshotScale.Css });
                var rect = geometry["rect"];
                double rx = Number(rect?["x"]), ry = Number(rect?["y"]), rw = Number(rect?["width"]), rh = Number(rect?["height"]);
                var x = Math.Min(width, Math.Max(0, (int)Math.Round(rx)));
                var y = Math.Min(height, Math.Max(0, (int)Math.Round(ry)));
                return new JsonObject
                {
                    ["image"] = $"data:image/jpeg;base64,{Convert.ToBase64String(jpeg)}",
                    ["width"] = width,
                    ["height"] = height,
                    ["highlight"] = new JsonObject
                    {
                        ["x"] = x,
                        ["y"] = y,
                        ["width"] = Math.Max(0, Math.Min(width - x, (int)Math.Round(rw + Math.Min(0, rx)))),
                        ["height"] = Math.Max(0, Math.Min(height - y, (int)Math.Round(rh + Math.Min(0, ry)))),
                    },
                };
            }
            catch (Exception exception) when (exception is PlaywrightException or InvalidOperationException or FormatException)
            {
                logger.LogWarning(exception, "Could not take the capture screenshot");
                return null;
            }
        }

        private static double Number(JsonNode? node) => node is JsonValue value && value.TryGetValue<double>(out var number) ? number : 0;

        public async ValueTask DisposeAsync()
        {
            Interlocked.Exchange(ref _finished, 1);
            foreach (var page in Pages().Where(page => !page.IsClosed))
            {
                try
                {
                    await page.EvaluateAsync("() => globalThis.__botreamPickerHost?.stop?.()");
                }
                catch (PlaywrightException)
                {
                    // Navigating or closed.
                }
            }
            // For DevTools connections this only disconnects; the browsers stay open.
            foreach (var browser in Browsers)
            {
                try
                {
                    await browser.CloseAsync();
                }
                catch (PlaywrightException)
                {
                    // Already gone.
                }
            }
        }
    }
}
