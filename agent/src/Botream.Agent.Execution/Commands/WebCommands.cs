using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>Shared helpers for the web commands.</summary>
internal static class Web
{
    /// <summary>The browser automation of this run (created on first use, closed when the run ends).</summary>
    public static IWebAutomation Session(TaskExecutionContext context, IWebAutomationFactory factory) =>
        context.GetOrAddResource(factory.Create);

    /// <summary>
    /// The automation with the page from <c>--browser:$var$</c> made current, or else the page whose
    /// title matches the <c>--window:$var$</c> window variable; without either the page used last
    /// stays current.
    /// </summary>
    public static async Task<IWebAutomation> TargetAsync(CommandNode command, TaskExecutionContext context, IWebAutomationFactory factory, CancellationToken cancellationToken)
    {
        if (command.Param("browser") is null && command.Param("window") is not null)
        {
            var web = Session(context, factory);
            var window = DesktopParams.Window(command, context);
            if (window.Title is null) throw new DslRuntimeException($"The window variable {command.Param("window")} needs a title to find the browser page");
            try
            {
                await web.UseByTitleAsync(window.Title, Timeout(command, context), cancellationToken);
            }
            catch (InvalidOperationException exception)
            {
                throw new DslRuntimeException($"{exception.Message} ({command.Param("window")})");
            }
            UseFrame(web, command, context);
            return web;
        }
        return Target(command, context, factory);
    }

    /// <summary><c>--frame</c>: the iframe the command's element is in; without it the page itself.</summary>
    private static void UseFrame(IWebAutomation web, CommandNode command, TaskExecutionContext context) =>
        web.UseFrame(command.Param("frame") is null ? null : command.Text(context, "frame"));

    /// <summary>
    /// The automation with the page from <c>--browser:$var$</c> made current; without the param the
    /// page used last stays current.
    /// </summary>
    public static IWebAutomation Target(CommandNode command, TaskExecutionContext context, IWebAutomationFactory factory)
    {
        var web = Session(context, factory);
        UseFrame(web, command, context);
        if (command.Param("browser") is null) return web;
        var value = command.Value(context, "browser");
        if (value is not IDictionary<string, object?> record
            || !(record.TryGetValue("Kind", out var kind) && ValueConverter.ToText(kind) == "browser")
            || !record.TryGetValue("SessionId", out var id))
        {
            // The usual mistake: a set --type:browser variable that no open ever filled.
            var holds = value switch
            {
                null or "" => "nothing",
                string text => $"the text '{(text.Length > 60 ? text[..60] + "…" : text)}'",
                _ => JsonData.Describe(value),
            };
            throw new DslRuntimeException(
                $"--browser must be a page from browser --action:open --output: {command.Param("browser")} holds {holds}. " +
                $"Give the open command --output:{command.Param("browser")?.Trim('$')} (a set --type:browser alone holds no page)");
        }
        try
        {
            web.Use(ValueConverter.ToText(id));
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException($"{exception.Message} ({command.Param("browser")})");
        }
        return web;
    }

    public static TimeSpan Timeout(CommandNode command, TaskExecutionContext context) =>
        TimeSpan.FromSeconds((double)command.Number(context, "timeout", 30));

    public static void SetOutput(CommandNode command, TaskExecutionContext context, object? value, bool required = false)
    {
        if (command.Param("output") is { } name) context.SetVariable(name, value);
        else if (required) throw new DslRuntimeException("Missing required parameter --output");
    }
}

/// <summary><c>browser --action:open|close|navigate|refresh|back|forward|screenshot|getcurrenturl|gettitle|executejs</c></summary>
public sealed class BrowserExecutor(IWebAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "browser";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        // For open, --browser is the browser type (edge, chrome, ...); elsewhere it is the target page.
        var web = action == "open" ? Web.Session(context, factory) : Web.Target(command, context, factory);
        switch (action)
        {
            case "open":
                var url = command.Param("url") is null ? null : command.Text(context, "url");
                var browserName = command.Text(context, "browser", "default");
                if (!Enum.TryParse<BrowserKind>(browserName, ignoreCase: true, out var browser))
                {
                    throw new DslRuntimeException($"Unknown browser '{browserName}'. Use default, chrome, edge or firefox.");
                }
                if (browser == BrowserKind.Firefox) context.Log(ExecutionLogLevel.Info, "Opening Firefox (the first run on an agent downloads its automation build)");
                var sessionId = await web.OpenAsync(url, browser, command.Bool(context, "headless", false), cancellationToken);
                var session = ValueConverter.NewRecord();
                session["Kind"] = "browser";
                session["SessionId"] = sessionId;
                session["Browser"] = web.Resolve(browser).ToString().ToLowerInvariant();
                session["Url"] = await web.GetUrlAsync(cancellationToken);
                Web.SetOutput(command, context, session);
                context.Log(ExecutionLogLevel.Debug, $"Browser opened{(url is null ? string.Empty : $" at {url}")}");
                break;
            case "close":
                await web.CloseAsync(cancellationToken);
                break;
            case "navigate":
                await web.NavigateAsync(command.Text(context, "url"), Web.Timeout(command, context), cancellationToken);
                break;
            case "refresh":
                await web.RefreshAsync(cancellationToken);
                break;
            case "scroll":
                await web.WheelAsync(null, (double)command.Number(context, "amount"), Web.Timeout(command, context), cancellationToken);
                break;
            case "back":
                await web.BackAsync(cancellationToken);
                break;
            case "forward":
                await web.ForwardAsync(cancellationToken);
                break;
            case "screenshot":
                await web.ScreenshotAsync(command.Text(context, "screenshot"), cancellationToken);
                break;
            case "getcurrenturl":
                Web.SetOutput(command, context, await web.GetUrlAsync(cancellationToken), required: true);
                break;
            case "gettitle":
                Web.SetOutput(command, context, await web.GetTitleAsync(cancellationToken), required: true);
                break;
            case "executejs":
                Web.SetOutput(command, context, await web.ExecuteScriptAsync(command.Text(context, "script"), cancellationToken));
                break;
            case "newtab":
                await Checked(web.NewTabAsync(command.Param("url") is null ? null : command.Text(context, "url"), cancellationToken));
                break;
            case "switchtab":
            {
                var title = command.Param("title") is null ? null : command.Text(context, "title");
                var tabUrl = command.Param("url") is null ? null : command.Text(context, "url");
                if (string.IsNullOrWhiteSpace(title) && string.IsNullOrWhiteSpace(tabUrl)) throw new DslRuntimeException("browser --action:switchtab needs --title or --url");
                await Checked(web.SwitchTabAsync(
                    string.IsNullOrWhiteSpace(title) ? null : title, string.IsNullOrWhiteSpace(tabUrl) ? null : tabUrl, Web.Timeout(command, context), cancellationToken));
                break;
            }
            case "closetab":
                await Checked(web.CloseTabAsync(cancellationToken));
                break;
            case "gettabs":
                Web.SetOutput(command, context, (await Checked(web.GetTabsAsync(cancellationToken))).Select(tab =>
                {
                    var record = ValueConverter.NewRecord();
                    record["Title"] = tab.Title;
                    record["Url"] = tab.Url;
                    record["IsCurrent"] = tab.IsCurrent;
                    return (object?)record;
                }).ToList(), required: true);
                break;
            case "ondialog":
                web.SetDialogAnswer(command.Bool(context, "accept", true), command.Param("text") is null ? null : command.Text(context, "text"));
                break;
            case "getlastdialog":
                Web.SetOutput(command, context, web.LastDialogMessage ?? string.Empty, required: true);
                break;
            case "getcookies":
                Web.SetOutput(command, context, (await web.GetCookiesAsync(cancellationToken)).Select(cookie =>
                {
                    var record = ValueConverter.NewRecord();
                    record["Name"] = cookie.Name;
                    record["Value"] = cookie.Value;
                    record["Domain"] = cookie.Domain;
                    record["Path"] = cookie.Path;
                    record["Expires"] = cookie.Expires;
                    return (object?)record;
                }).ToList(), required: true);
                break;
            case "setcookie":
                await Checked(web.SetCookieAsync(
                    command.Text(context, "name"),
                    command.Text(context, "value"),
                    command.Param("domain") is null ? null : command.Text(context, "domain"),
                    command.Param("path") is null ? null : command.Text(context, "path"),
                    cancellationToken));
                break;
            case "clearcookies":
                await web.ClearCookiesAsync(cancellationToken);
                break;
            default:
                throw new DslRuntimeException($"Unknown browser action '{command.Param("action")}'");
        }
    }

    /// <summary>Problems the task author can fix (no such tab, last tab…) as plain task errors.</summary>
    private static async Task Checked(Task action)
    {
        try
        {
            await action;
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }

    private static async Task<T> Checked<T>(Task<T> action)
    {
        await Checked((Task)action);
        return await action;
    }
}

/// <summary><c>capture --action:... --dompath:selector</c>: interacts with one page element.</summary>
public sealed class CaptureExecutor(IWebAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "capture";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var web = await Web.TargetAsync(command, context, factory, cancellationToken);
        var selector = command.Text(context, "dompath");
        var timeout = Web.Timeout(command, context);
        var ct = cancellationToken;
        var action = command.Required("action").ToLowerInvariant();
        var fallbacks = ElementLocating.Fallbacks(command, context);
        var anchor = command.Param("anchor") is null ? null : command.Text(context, "anchor").Trim();
        if (string.IsNullOrEmpty(anchor)) anchor = null;
        var position = ElementLocating.Position(command, context);

        // With an anchor, the selector may match several elements: the one closest to the anchor is meant.
        async Task<string> Resolve(string candidate) => anchor is null ? candidate : await Checked(web.ResolveNearAsync(candidate, anchor, position, timeout, ct));

        if (action == "exists")
        {
            var found = await web.ExistsAsync(selector, ct) || await ElementLocating.FirstExistingAsync(fallbacks, candidate => web.ExistsAsync(candidate, ct)) is not null;
            Web.SetOutput(command, context, found, required: true);
            return;
        }
        if (action == "extract")
        {
            await ExtractAsync(web, selector, command, context, timeout, ct);
            return;
        }
        var check = ElementCheck.For(command, context, "web");
        await ElementLocating.WithFallbackAsync(
            selector,
            fallbacks,
            async candidate =>
            {
                var target = await Resolve(candidate);
                await ElementCheck.AroundAsync(check, () => web.ReadPropertiesAsync(target, check!.Locators, ct), () => ActAsync(action, target, web, command, context, timeout, ct));
            },
            candidate => web.ExistsAsync(candidate, ct),
            candidate => $"web element '{candidate}'",
            context,
            ElementHealing.For<string>(command, context, "web", action, $"web element '{selector}'", selector, tag => web.FindCandidatesAsync(tag, ct), locator => locator),
            check);
    }

    private static async Task ActAsync(string action, string selector, IWebAutomation web, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken ct)
    {
        switch (action)
        {
            case "click": await web.ClickAsync(selector, WebClickKind.Single, timeout, ct); break;
            case "doubleclick": await web.ClickAsync(selector, WebClickKind.Double, timeout, ct); break;
            case "rightclick": await web.ClickAsync(selector, WebClickKind.Right, timeout, ct); break;
            case "settext":
            case "type": // the action's old name (tasks saved by older servers)
                await web.TypeAsync(selector, command.Text(context, "value"), timeout, ct);
                break;
            case "appendtext":
            {
                var current = await web.GetPropertyAsync(selector, "value", timeout, ct) ?? string.Empty;
                await web.TypeAsync(selector, current + command.Text(context, "value"), timeout, ct);
                break;
            }
            case "clear": await web.ClearAsync(selector, timeout, ct); break;
            case "sendkeys":
            {
                IReadOnlyList<Botream.Agent.Core.Input.KeyToken> keys;
                try
                {
                    keys = Botream.Agent.Core.Input.KeySequence.Parse(command.Text(context, "keys"));
                }
                catch (FormatException exception)
                {
                    throw new DslRuntimeException(exception.Message);
                }
                await web.SendKeysAsync(selector, keys, timeout, ct);
                break;
            }
            case "select": await web.SelectAsync(selector, command.Text(context, "value"), timeout, ct); break;
            case "selectindex":
            {
                var index = command.Number(context, "index");
                if (index < 1 || index != decimal.Truncate(index)) throw new DslRuntimeException($"--index must be a whole number from 1, not {index}");
                await Checked(SelectIndexAsync(web, selector, (int)index, timeout, ct));
                break;
            }
            case "check": await web.SetCheckedAsync(selector, true, timeout, ct); break;
            case "uncheck": await web.SetCheckedAsync(selector, false, timeout, ct); break;
            case "hover": await web.HoverAsync(selector, timeout, ct); break;
            case "focus": await web.FocusAsync(selector, timeout, ct); break;
            case "submit": await web.SubmitAsync(selector, timeout, ct); break;
            case "scrollto": await web.ScrollIntoViewAsync(selector, timeout, ct); break;
            case "scroll": await web.WheelAsync(selector, (double)command.Number(context, "amount"), timeout, ct); break;
            case "waitfor": await web.WaitForElementAsync(selector, timeout, ct); break;
            case "screenshot": await web.ElementScreenshotAsync(selector, command.Text(context, "path"), timeout, ct); break;
            case "upload":
            {
                var files = Credentials.SplitList(command.Text(context, "file")).Select(Path.GetFullPath).ToList();
                if (files.Count == 0) throw new DslRuntimeException("--file is empty: nothing to upload");
                foreach (var file in files)
                {
                    if (!File.Exists(file)) throw new DslRuntimeException($"File not found: {file}");
                }
                await web.UploadAsync(selector, files, timeout, ct);
                break;
            }
            case "download":
            {
                var saved = await web.DownloadAsync(selector, Path.GetFullPath(command.Text(context, "path")), timeout, ct);
                context.Log(ExecutionLogLevel.Info, $"Downloaded {saved}");
                Web.SetOutput(command, context, saved);
                break;
            }
            case "gettext":
                Web.SetOutput(command, context, await web.GetTextAsync(selector, timeout, ct), required: true);
                break;
            case "gettable":
            {
                var read = await Checked(web.GetTableAsync(selector, timeout, ct));
                var header = command.Bool(context, "header", true);
                // The thead's last row names the columns; without a thead, the first row does.
                var rows = header && read.HeadRows > 0
                    ? read.Rows.Skip(read.HeadRows - 1).Select(row => row.ToList()).ToList()
                    : read.Rows.Select(row => row.ToList()).ToList();
                var table = CsvText.ToTable(rows, header);
                context.Log(ExecutionLogLevel.Debug, $"Read a table of {table.Count} row(s) and {table.Columns.Count} column(s)");
                Web.SetOutput(command, context, table, required: true);
                break;
            }
            case "getproperty":
            case "getattribute":
                Web.SetOutput(command, context, await Checked(web.GetPropertyAsync(selector, command.Text(context, "property"), timeout, ct)), required: true);
                break;
            case "setproperty":
                await web.SetPropertyAsync(selector, command.Text(context, "property"), command.Text(context, "value"), timeout, ct);
                break;
            default:
                throw new DslRuntimeException($"Unknown capture action '{command.Param("action")}'");
        }
    }

    /// <summary>
    /// <c>capture --action:extract</c>: every item matching --dompath becomes a row with the
    /// --columns, page after page with --next (up to --maxpages), at most --maxrows rows.
    /// </summary>
    private static async Task ExtractAsync(IWebAutomation web, string selector, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken ct)
    {
        var columns = ExtractColumns(command, context);
        var next = command.Param("next") is null ? null : command.Text(context, "next").Trim();
        var maxPages = (int)command.Number(context, "maxpages", 10);
        var maxRows = (int)command.Number(context, "maxrows", 0);
        if (maxPages < 1) throw new DslRuntimeException($"--maxpages must be 1 or more, not {maxPages}");
        if (maxRows < 0) throw new DslRuntimeException($"--maxrows must be 0 (all) or more, not {maxRows}");

        var extraction = await Checked(web.ExtractAsync(new WebExtractRequest(selector, columns, string.IsNullOrEmpty(next) ? null : next, maxPages, maxRows), timeout, ct));
        var rows = new List<List<string>> { columns.Select(column => column.Name).ToList() };
        rows.AddRange(extraction.Rows.Select(row => row.ToList()));
        var table = CsvText.ToTable(rows, header: true);
        context.Log(
            extraction.Rows.Count == 0 ? ExecutionLogLevel.Warning : ExecutionLogLevel.Info,
            extraction.Rows.Count == 0
                ? $"Extract data: no items found for {selector} ({extraction.StopReason}); the table is empty"
                : $"Extracted {table.Count} row(s) from {extraction.Pages} page(s); stopped because {extraction.StopReason}");
        Web.SetOutput(command, context, table, required: true);
    }

    /// <summary>--columns: a JSON list of { name, path, read }; names, paths and read modes may hold variables.</summary>
    internal static IReadOnlyList<WebExtractColumn> ExtractColumns(CommandNode command, TaskExecutionContext context)
    {
        var raw = command.Param("columns") ?? throw new DslRuntimeException("Missing required parameter --columns");
        System.Text.Json.JsonElement list;
        try
        {
            list = System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(raw);
        }
        catch (System.Text.Json.JsonException)
        {
            throw new DslRuntimeException("--columns must be a JSON list of columns, e.g. [{\"name\":\"Title\",\"path\":\".//h3\",\"read\":\"text\"}]");
        }
        if (list.ValueKind != System.Text.Json.JsonValueKind.Array) throw new DslRuntimeException("--columns must be a JSON list of columns");
        var columns = new List<WebExtractColumn>();
        foreach (var entry in list.EnumerateArray())
        {
            if (entry.ValueKind != System.Text.Json.JsonValueKind.Object) throw new DslRuntimeException($"--columns: column {columns.Count + 1} must be an object with name, path and read");
            string Field(string name, string fallback) =>
                entry.TryGetProperty(name, out var value) && value.ValueKind == System.Text.Json.JsonValueKind.String ? context.Interpolate(value.GetString() ?? string.Empty).Trim() : fallback;
            var name = Field("name", string.Empty);
            if (name.Length == 0) throw new DslRuntimeException($"--columns: column {columns.Count + 1} has no name");
            if (columns.Any(column => column.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) throw new DslRuntimeException($"--columns: there are two columns named '{name}'");
            var path = Field("path", ".");
            var read = Field("read", "text");
            columns.Add(new WebExtractColumn(name, path.Length == 0 ? "." : path, read.Length == 0 ? "text" : read));
        }
        if (columns.Count == 0) throw new DslRuntimeException("--columns: add at least one column");
        return columns;
    }

    private static async Task<bool> SelectIndexAsync(IWebAutomation web, string selector, int index, TimeSpan timeout, CancellationToken ct)
    {
        await web.SelectIndexAsync(selector, index, timeout, ct);
        return true;
    }

    /// <summary>Problems the task author can fix (nothing on the anchor's side, no such option) as plain task errors.</summary>
    private static async Task<T> Checked<T>(Task<T> resolve)
    {
        try
        {
            return await resolve;
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }
}
