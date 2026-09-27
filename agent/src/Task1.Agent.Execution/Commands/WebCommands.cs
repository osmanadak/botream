using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Execution.Variables;

namespace Task1.Agent.Execution.Commands;

/// <summary>Shared helpers for the web commands.</summary>
internal static class Web
{
    /// <summary>The browser automation of this run (created on first use, closed when the run ends).</summary>
    public static IWebAutomation Session(TaskExecutionContext context, IWebAutomationFactory factory) =>
        context.GetOrAddResource(factory.Create);

    /// <summary>
    /// The automation with the page from <c>--browser:$var</c> made current, or else the page whose
    /// title matches the <c>--window:$var</c> window variable; without either the page used last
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
            return web;
        }
        return Target(command, context, factory);
    }

    /// <summary>
    /// The automation with the page from <c>--browser:$var</c> made current; without the param the
    /// page used last stays current.
    /// </summary>
    public static IWebAutomation Target(CommandNode command, TaskExecutionContext context, IWebAutomationFactory factory)
    {
        var web = Session(context, factory);
        if (command.Param("browser") is null) return web;
        var value = command.Value(context, "browser");
        if (value is not IDictionary<string, object?> record
            || !(record.TryGetValue("Kind", out var kind) && ValueConverter.ToText(kind) == "browser")
            || !record.TryGetValue("SessionId", out var id))
        {
            throw new DslRuntimeException($"--browser must be a variable from browser --action:open --output (got '{command.Param("browser")}')");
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
            default:
                throw new DslRuntimeException($"Unknown browser action '{command.Param("action")}'");
        }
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

        switch (command.Required("action").ToLowerInvariant())
        {
            case "click": await web.ClickAsync(selector, WebClickKind.Single, timeout, ct); break;
            case "doubleclick": await web.ClickAsync(selector, WebClickKind.Double, timeout, ct); break;
            case "rightclick": await web.ClickAsync(selector, WebClickKind.Right, timeout, ct); break;
            case "type": await web.TypeAsync(selector, command.Text(context, "value"), timeout, ct); break;
            case "clear": await web.ClearAsync(selector, timeout, ct); break;
            case "select": await web.SelectAsync(selector, command.Text(context, "value"), timeout, ct); break;
            case "check": await web.SetCheckedAsync(selector, true, timeout, ct); break;
            case "uncheck": await web.SetCheckedAsync(selector, false, timeout, ct); break;
            case "hover": await web.HoverAsync(selector, timeout, ct); break;
            case "focus": await web.FocusAsync(selector, timeout, ct); break;
            case "submit": await web.SubmitAsync(selector, timeout, ct); break;
            case "scrollto": await web.ScrollIntoViewAsync(selector, timeout, ct); break;
            case "waitfor": await web.WaitForElementAsync(selector, timeout, ct); break;
            case "screenshot": await web.ElementScreenshotAsync(selector, command.Text(context, "path"), timeout, ct); break;
            case "exists":
                Web.SetOutput(command, context, await web.ExistsAsync(selector, ct), required: true);
                break;
            case "gettext":
                Web.SetOutput(command, context, await web.GetTextAsync(selector, timeout, ct), required: true);
                break;
            case "getproperty":
            case "getattribute":
                Web.SetOutput(command, context, await web.GetPropertyAsync(selector, command.Text(context, "property"), timeout, ct), required: true);
                break;
            case "setproperty":
                await web.SetPropertyAsync(selector, command.Text(context, "property"), command.Text(context, "value"), timeout, ct);
                break;
            default:
                throw new DslRuntimeException($"Unknown capture action '{command.Param("action")}'");
        }
    }
}

/// <summary><c>wait --type:element|pageload|url</c></summary>
public sealed class WaitExecutor(IWebAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "wait";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var web = Web.Target(command, context, factory);
        var timeout = Web.Timeout(command, context);
        return command.Required("type").ToLowerInvariant() switch
        {
            "element" => web.WaitForElementAsync(command.Text(context, "dompath"), timeout, cancellationToken),
            "pageload" => web.WaitForPageLoadAsync(timeout, cancellationToken),
            "url" => web.WaitForUrlAsync(command.Text(context, "value"), timeout, cancellationToken),
            _ => throw new DslRuntimeException($"Unknown wait type '{command.Param("type")}'"),
        };
    }
}
