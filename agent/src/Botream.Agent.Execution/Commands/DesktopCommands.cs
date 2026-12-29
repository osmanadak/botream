using Botream.Agent.Core.Input;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>Shared helpers for desktop commands.</summary>
public static class DesktopParams
{
    /// <summary>
    /// A window reference: the record created by <c>set --type:window</c> (Path/Title, wildcards
    /// allowed) or plain text, which is treated as a title pattern.
    /// </summary>
    public static WindowQuery ToWindowQuery(object? value)
    {
        if (value is IDictionary<string, object?> record)
        {
            string? Part(string key) => record.TryGetValue(key, out var part) && ValueConverter.ToText(part) is { Length: > 0 } text ? text : null;
            // Variables from window open/attach carry the handle of that one window.
            long? handle = Part("Handle") is { } raw && long.TryParse(raw, out var parsed) && parsed != 0 ? parsed : null;
            var query = new WindowQuery(Part("Path"), Part("Title"), handle);
            return query.Path is null && query.Title is null && query.Handle is null
                ? throw new DslRuntimeException("The window variable has neither a path nor a title")
                : query;
        }
        var title = ValueConverter.ToText(value);
        return title.Length > 0 ? new WindowQuery(null, title) : throw new DslRuntimeException("--window is empty");
    }

    public static WindowQuery Window(CommandNode command, TaskExecutionContext context) =>
        ToWindowQuery(command.Value(context, "window") ?? throw new DslRuntimeException("Missing required parameter --window"));

    /// <summary>The element from <c>--window --by --target</c>, searched with <c>--technology</c>.</summary>
    public static ElementQuery Element(CommandNode command, TaskExecutionContext context)
    {
        var locatorName = command.Required("by");
        return Enum.TryParse<ElementLocator>(locatorName, ignoreCase: true, out var locator)
            ? new ElementQuery(Window(command, context), locator, command.Text(context, "target")) { Technology = Technology(command, context) }
            : throw new DslRuntimeException($"Unknown locator '{locatorName}'. Use automationid, name, classname, xpath or index.");
    }

    /// <summary><c>--technology:auto|uia3|uia2</c> (case-insensitive); absent or empty is auto.</summary>
    public static DesktopTechnology Technology(CommandNode command, TaskExecutionContext context)
    {
        var text = command.Param("technology") is null ? null : command.Text(context, "technology");
        return DesktopTechnologies.TryParse(text, out var technology)
            ? technology
            : throw new DslRuntimeException($"--technology must be auto, uia3 or uia2, not '{text}'");
    }

    /// <summary>
    /// A locator written as text: <c>name=OK</c>, <c>automationid=btnSave</c>, <c>classname=Button</c>,
    /// or an XPath (anything starting with <c>/</c> or <c>(</c>); used by <c>--anchor</c> and <c>--fallback</c>.
    /// </summary>
    public static ElementQuery ParseLocator(string text, WindowQuery window, DesktopTechnology technology = DesktopTechnology.Auto)
    {
        var trimmed = text.Trim();
        if (trimmed.StartsWith('/') || trimmed.StartsWith('(')) return new ElementQuery(window, ElementLocator.XPath, trimmed) { Technology = technology };
        var separator = trimmed.IndexOf('=');
        if (separator > 0 && Enum.TryParse<ElementLocator>(trimmed[..separator].Trim(), ignoreCase: true, out var locator) && locator != ElementLocator.Index)
        {
            return new ElementQuery(window, locator, trimmed[(separator + 1)..].Trim()) { Technology = technology };
        }
        throw new DslRuntimeException($"'{trimmed}' is not a locator. Write name=…, automationid=…, classname=… or an XPath");
    }

    /// <summary>The <c>--anchor</c> element (in the command's window, with its technology), or null.</summary>
    public static ElementQuery? Anchor(CommandNode command, TaskExecutionContext context, WindowQuery window)
    {
        if (command.Param("anchor") is null) return null;
        var text = command.Text(context, "anchor");
        return string.IsNullOrWhiteSpace(text) ? null : ParseLocator(text, window, Technology(command, context));
    }

    /// <summary>The <c>--fallback</c> locators (in the command's window, with its technology).</summary>
    public static IReadOnlyList<ElementQuery> Fallbacks(CommandNode command, TaskExecutionContext context, WindowQuery window)
    {
        var technology = Technology(command, context);
        return ElementLocating.Fallbacks(command, context).Select(text => ParseLocator(text, window, technology)).ToList();
    }

    /// <summary><c>--x --y --width --height</c>: a part of the window (or screen); null means all of it.</summary>
    internal static ScreenArea? Area(CommandNode command, TaskExecutionContext context)
    {
        if (command.Param("x") is null && command.Param("y") is null && command.Param("width") is null && command.Param("height") is null) return null;
        if (command.Param("width") is null || command.Param("height") is null) throw new DslRuntimeException("An area needs --width and --height (--x and --y default to 0)");
        var area = new ScreenArea(
            (int)command.Number(context, "x", 0),
            (int)command.Number(context, "y", 0),
            (int)command.Number(context, "width"),
            (int)command.Number(context, "height"));
        return area.Width > 0 && area.Height > 0 ? area : throw new DslRuntimeException("--width and --height must be greater than 0");
    }

    internal static IDesktopAutomation Session(TaskExecutionContext context, IDesktopAutomationFactory factory) =>
        context.GetOrAddResource(factory.Create);

    internal static TimeSpan Timeout(CommandNode command, TaskExecutionContext context, double defaultSeconds) =>
        TimeSpan.FromSeconds((double)command.Number(context, "timeout", (decimal)defaultSeconds));

    internal static Dictionary<string, object?> ToRecord(WindowInfo window)
    {
        var record = ValueConverter.NewRecord();
        record["Kind"] = "window";
        record["Title"] = window.Title;
        record["Path"] = window.Path;
        record["ProcessId"] = (decimal)window.ProcessId;
        record["X"] = (decimal)window.X;
        record["Y"] = (decimal)window.Y;
        record["Width"] = (decimal)window.Width;
        record["Height"] = (decimal)window.Height;
        record["IsMinimized"] = window.IsMinimized;
        record["IsMaximized"] = window.IsMaximized;
        record["Handle"] = (decimal)window.Handle;
        return record;
    }
}

/// <summary><c>window --action:activate|close|maximize|minimize|restore|resize|move|exists|wait|getproperty|list</c></summary>
public sealed class WindowExecutor(IDesktopAutomationFactory factory) : ICommandExecutor
{
    /// <summary>How long actions wait for the window to appear (wait uses --timeout, default 30s).</summary>
    private const double ActionTimeoutSeconds = 5;

    public string CommandType => "window";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var desktop = DesktopParams.Session(context, factory);
        var action = command.Required("action").ToLowerInvariant();
        if (action == "list")
        {
            var windows = await desktop.ListWindowsAsync(cancellationToken);
            Web.SetOutput(command, context, windows.Select(window => (object?)DesktopParams.ToRecord(window)).ToList(), required: true);
            return;
        }

        if (action is "open" or "attach")
        {
            var info = action == "open"
                ? await desktop.LaunchAsync(
                    command.Text(context, "path"),
                    command.Param("arguments") is null ? null : command.Text(context, "arguments"),
                    command.Param("title") is null ? null : command.Text(context, "title"),
                    DesktopParams.Timeout(command, context, 30),
                    cancellationToken)
                : await desktop.WaitForWindowAsync(AttachQuery(command, context), DesktopParams.Timeout(command, context, 30), cancellationToken);
            Web.SetOutput(command, context, DesktopParams.ToRecord(info), required: true);
            context.Log(ExecutionLogLevel.Debug, $"Window '{info.Title}' {(action == "open" ? "opened" : "attached")}");
            return;
        }

        var window = DesktopParams.Window(command, context);
        var timeout = DesktopParams.Timeout(command, context, action == "wait" ? 30 : ActionTimeoutSeconds);
        switch (action)
        {
            case "activate": await desktop.WindowActionAsync(window, WindowAction.Activate, timeout, cancellationToken); break;
            case "close": await desktop.WindowActionAsync(window, WindowAction.Close, timeout, cancellationToken); break;
            case "maximize": await desktop.WindowActionAsync(window, WindowAction.Maximize, timeout, cancellationToken); break;
            case "minimize": await desktop.WindowActionAsync(window, WindowAction.Minimize, timeout, cancellationToken); break;
            case "restore": await desktop.WindowActionAsync(window, WindowAction.Restore, timeout, cancellationToken); break;
            case "resize":
                await desktop.ResizeWindowAsync(window, (int)command.Number(context, "width"), (int)command.Number(context, "height"), timeout, cancellationToken);
                break;
            case "move":
                await desktop.MoveWindowAsync(window, (int)command.Number(context, "x"), (int)command.Number(context, "y"), timeout, cancellationToken);
                break;
            case "wait":
                await desktop.WaitForWindowAsync(window, timeout, cancellationToken);
                break;
            case "exists":
                Web.SetOutput(command, context, await desktop.WaitForWindowStateAsync(window, true, TimeSpan.Zero, cancellationToken), required: true);
                break;
            case "getproperty":
                var info = DesktopParams.ToRecord(await desktop.WaitForWindowAsync(window, timeout, cancellationToken));
                var property = command.Text(context, "property");
                Web.SetOutput(command, context, info.TryGetValue(property, out var value)
                    ? value
                    : throw new DslRuntimeException($"Unknown window property '{property}'. Use one of: {string.Join(", ", info.Keys)}"), required: true);
                break;
            default:
                throw new DslRuntimeException($"Unknown window action '{command.Param("action")}'");
        }
    }

    /// <summary><c>attach --title --path</c>: patterns for an already open window (at least one).</summary>
    private static WindowQuery AttachQuery(CommandNode command, TaskExecutionContext context)
    {
        var title = command.Param("title") is null ? null : command.Text(context, "title");
        var path = command.Param("path") is null ? null : command.Text(context, "path");
        return string.IsNullOrWhiteSpace(title) && string.IsNullOrWhiteSpace(path)
            ? throw new DslRuntimeException("window --action:attach needs --title or --path")
            : new WindowQuery(path, title);
    }
}

/// <summary><c>desktop --action:... --window --by --target</c>: UI Automation element actions.</summary>
public sealed class DesktopExecutor(IDesktopAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "desktop";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var desktop = DesktopParams.Session(context, factory);
        var element = DesktopParams.Element(command, context);
        var timeout = DesktopParams.Timeout(command, context, 30);
        var ct = cancellationToken;
        var action = command.Required("action").ToLowerInvariant();
        var fallbacks = DesktopParams.Fallbacks(command, context, element.Window);
        var anchor = DesktopParams.Anchor(command, context, element.Window);
        var position = ElementLocating.Position(command, context);

        async Task<ElementQuery> Resolve(ElementQuery candidate) => anchor is null ? candidate : await Checked(desktop.ResolveNearAsync(candidate, anchor, position, timeout, ct));

        if (action == "exists")
        {
            var found = await desktop.ElementExistsAsync(element, TimeSpan.FromSeconds(2), ct)
                || await ElementLocating.FirstExistingAsync(fallbacks, candidate => desktop.ElementExistsAsync(candidate, TimeSpan.Zero, ct)) is not null;
            Web.SetOutput(command, context, found, required: true);
            return;
        }
        // Self-healing candidates; with auto the tree they came from finds the healed element.
        var healedTechnology = element.Technology;
        async Task<IReadOnlyList<ElementCandidate>> Candidates(string? controlType)
        {
            if (element.Technology != DesktopTechnology.Auto) return await desktop.FindCandidatesAsync(element.Window, controlType, element.Technology, timeout, ct);
            var uia3 = await desktop.FindCandidatesAsync(element.Window, controlType, DesktopTechnology.Uia3, timeout, ct);
            if (uia3.Count > 0)
            {
                healedTechnology = DesktopTechnology.Uia3;
                return uia3;
            }
            healedTechnology = DesktopTechnology.Uia2;
            return await desktop.FindCandidatesAsync(element.Window, controlType, DesktopTechnology.Uia2, TimeSpan.Zero, ct);
        }

        var check = ElementCheck.For(command, context, "desktop");
        await ElementLocating.WithFallbackAsync(
            element,
            fallbacks,
            async candidate =>
            {
                var target = await Resolve(candidate);
                await ElementCheck.AroundAsync(check, () => desktop.ReadElementPropertiesAsync(target, ct), () => ActAsync(action, target, desktop, command, context, timeout, ct));
            },
            candidate => desktop.ElementExistsAsync(candidate, TimeSpan.Zero, ct),
            candidate => $"element with {candidate.By.ToString().ToLowerInvariant()} '{candidate.Target}'",
            context,
            ElementHealing.For<ElementQuery>(
                command,
                context,
                "desktop",
                action,
                $"element with {element.By.ToString().ToLowerInvariant()} '{element.Target}'",
                $"{element.By.ToString().ToLowerInvariant()}={element.Target}",
                Candidates,
                locator => element with { By = ElementLocator.XPath, Target = locator, Technology = healedTechnology }),
            check);
    }

    private static async Task<ElementQuery> Checked(Task<ElementQuery> resolve)
    {
        try
        {
            return await resolve;
        }
        catch (Exception exception) when (exception is InvalidOperationException or ArgumentException)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }

    private static async Task ActAsync(string action, ElementQuery element, IDesktopAutomation desktop, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken ct)
    {
        switch (action)
        {
            case "click": await desktop.ElementActionAsync(element, ElementAction.Click, null, timeout, ct); break;
            case "doubleclick": await desktop.ElementActionAsync(element, ElementAction.DoubleClick, null, timeout, ct); break;
            case "rightclick": await desktop.ElementActionAsync(element, ElementAction.RightClick, null, timeout, ct); break;
            case "settext":
            case "type": // the action's old name (tasks saved by older servers)
                await desktop.ElementActionAsync(element, ElementAction.Type, command.Text(context, "value"), timeout, ct);
                break;
            case "appendtext":
            {
                var current = await desktop.GetElementPropertyAsync(element, "value", timeout, ct) ?? string.Empty;
                await desktop.ElementActionAsync(element, ElementAction.Type, current + command.Text(context, "value"), timeout, ct);
                break;
            }
            case "clear": await desktop.ElementActionAsync(element, ElementAction.Clear, null, timeout, ct); break;
            case "select": await desktop.ElementActionAsync(element, ElementAction.Select, command.Text(context, "value"), timeout, ct); break;
            case "check": await desktop.ElementActionAsync(element, ElementAction.Check, null, timeout, ct); break;
            case "uncheck": await desktop.ElementActionAsync(element, ElementAction.Uncheck, null, timeout, ct); break;
            case "hover": await desktop.ElementActionAsync(element, ElementAction.Hover, null, timeout, ct); break;
            case "focus": await desktop.ElementActionAsync(element, ElementAction.Focus, null, timeout, ct); break;
            case "expandcollapse": await desktop.ElementActionAsync(element, ElementAction.ExpandCollapse, null, timeout, ct); break;
            case "scrollto": await desktop.ElementActionAsync(element, ElementAction.ScrollTo, null, timeout, ct); break;
            case "waitfor": await desktop.ElementActionAsync(element, ElementAction.WaitFor, null, timeout, ct); break;
            case "getproperty":
                Web.SetOutput(command, context, await desktop.GetElementPropertyAsync(element, command.Text(context, "property"), timeout, ct), required: true);
                break;
            case "setproperty":
                await desktop.SetElementPropertyAsync(element, command.Text(context, "property"), command.Text(context, "value"), timeout, ct);
                break;
            case "getchildren":
                var children = await desktop.GetChildrenAsync(element, timeout, ct);
                Web.SetOutput(command, context, children.Select(child =>
                {
                    var record = ValueConverter.NewRecord();
                    record["Name"] = child.Name;
                    record["AutomationId"] = child.AutomationId;
                    record["ClassName"] = child.ClassName;
                    record["ControlType"] = child.ControlType;
                    return (object?)record;
                }).ToList(), required: true);
                break;
            default:
                throw new DslRuntimeException($"Unknown desktop action '{command.Param("action")}'");
        }
    }
}

/// <summary><c>sendkeys --window --keys --interval --activate</c></summary>
public sealed class SendKeysExecutor(IDesktopAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "sendkeys";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        IReadOnlyList<KeyToken> keys;
        try
        {
            keys = KeySequence.Parse(command.Text(context, "keys"));
        }
        catch (FormatException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
        return DesktopParams.Session(context, factory).SendKeysAsync(
            DesktopParams.Window(command, context),
            keys,
            TimeSpan.FromMilliseconds((double)command.Number(context, "interval", 0)),
            command.Bool(context, "activate", true),
            DesktopParams.Timeout(command, context, 10),
            cancellationToken);
    }
}
