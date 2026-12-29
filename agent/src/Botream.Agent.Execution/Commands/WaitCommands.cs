using System.Diagnostics;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>wait --type:...</c>: waits until something happens (a file appears, a window closes, the
/// screen changes, ...), checking every 250 ms for up to <c>--timeout</c> seconds. On timeout the
/// task goes on with a warning (and <c>--output</c>, when given, receives false); with
/// <c>--failontimeout:true</c> the command fails instead. It also answers the screen conditions of
/// <c>if</c>/<c>elseif</c> (<see cref="IScreenStateProbe"/>).
/// </summary>
public sealed class WaitExecutor(IWebAutomationFactory webFactory, IDesktopAutomationFactory desktopFactory, IScreenHighlighter? highlighter = null) : ICommandExecutor, IScreenStateProbe
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(250);

    public string CommandType => "wait";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var type = command.Required("type").ToLowerInvariant();
        var timeout = Web.Timeout(command, context);
        var stopwatch = Stopwatch.StartNew();
        var (met, what) = await WaitAsync(type, command, context, timeout, cancellationToken);

        if (command.Param("output") is { } output) context.SetVariable(output, met);
        if (!met && command.Bool(context, "failontimeout", false)) throw new DslRuntimeException($"Timed out after {timeout.TotalSeconds:0.##}s waiting until {what}");
        if (met) context.Log(ExecutionLogLevel.Debug, $"Waited {stopwatch.Elapsed.TotalSeconds:0.##}s until {what}");
        else context.Log(ExecutionLogLevel.Warning, $"Gave up after {timeout.TotalSeconds:0.##}s waiting until {what}; the task goes on");
    }

    private async Task<(bool Met, string What)> WaitAsync(string type, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken ct)
    {
        switch (type)
        {
            case "fileexists":
            case "filenotexists":
            case "folderexists":
            case "foldernotexists":
            {
                var path = command.Text(context, "path");
                var files = type.StartsWith("file", StringComparison.Ordinal);
                var shouldExist = !type.Contains("not", StringComparison.Ordinal);
                var met = await PollAsync(() => Task.FromResult(ConditionEvaluator.PathExists(path, files) == shouldExist), timeout, ct);
                return (met, $"{(files ? "file" : "folder")} '{path}' {(shouldExist ? "exists" : "is gone")}");
            }
            case "windowexists":
            case "windownotexists":
            {
                var window = DesktopParams.Window(command, context);
                var shouldExist = type == "windowexists";
                var met = await Desktop(context).WaitForWindowStateAsync(window, shouldExist, timeout, ct);
                return (met, $"window {window} {(shouldExist ? "is open" : "is closed")}");
            }
            case "desktopelement":
            case "desktopelementgone":
            {
                var element = DesktopParams.Element(command, context);
                var shouldExist = type == "desktopelement";
                var met = await DesktopElementStateAsync(element, shouldExist, command, context, timeout, ct);
                return (met, $"element with {element.By.ToString().ToLowerInvariant()} '{element.Target}' {(shouldExist ? "appears" : "disappears")} in window {element.Window}");
            }
            case "image":
            case "imagegone":
            {
                var shouldExist = type == "image";
                var met = await WaitForStateAsync(ScreenTarget.Image, shouldExist, command, context, timeout, ct);
                return (met, $"the picture {(shouldExist ? "is on the screen" : "is gone from the screen")}");
            }
            case "screenchange":
                return await ScreenChangeAsync(command, context, timeout, ct);
            case "element":
            case "elementgone":
            {
                var web = Web.Target(command, context, webFactory);
                var selector = command.Text(context, "dompath");
                var met = type == "element"
                    ? await UntilTimeoutAsync(web.WaitForElementAsync(selector, timeout, ct))
                    : await UntilTimeoutAsync(web.WaitForElementHiddenAsync(selector, timeout, ct));
                if (!met && type == "element")
                {
                    // The page changed: one of the fallback locators may show the element instead.
                    var alternative = await ElementLocating.FirstExistingAsync(ElementLocating.Fallbacks(command, context), candidate => web.ExistsAsync(candidate, ct));
                    if (alternative is not null)
                    {
                        context.Log(ExecutionLogLevel.Warning, $"Not found: web element '{selector}'. Its fallback '{alternative}' is on the page; re-capture the element so the task stays reliable");
                        met = true;
                    }
                }
                return (met, $"web element '{selector}' {(type == "element" ? "is visible" : "is gone")}");
            }
            case "pageload":
                return (await UntilTimeoutAsync(Web.Target(command, context, webFactory).WaitForPageLoadAsync(timeout, ct)), "the page has loaded");
            case "url":
            {
                var pattern = command.Text(context, "value");
                return (await UntilTimeoutAsync(Web.Target(command, context, webFactory).WaitForUrlAsync(pattern, timeout, ct)), $"the URL matches '{pattern}'");
            }
            default:
                throw new DslRuntimeException($"Unknown wait type '{command.Param("type")}'");
        }
    }

    /// <summary>
    /// <c>--until:change</c> (default): until the area differs from how it looked at the start.
    /// <c>--until:stable</c>: until it has not changed for <c>--stablefor</c> seconds (a page or
    /// report finished drawing). Up to <c>--tolerance</c> percent of the pixels may differ without
    /// counting as a change (e.g. a blinking cursor or clock).
    /// </summary>
    private async Task<(bool Met, string What)> ScreenChangeAsync(CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken ct)
    {
        var desktop = Desktop(context);
        WindowQuery? window = command.Param("window") is null ? null : DesktopParams.Window(command, context);
        var area = DesktopParams.Area(command, context);
        var until = command.Text(context, "until", "change").ToLowerInvariant();
        if (until is not ("change" or "stable")) throw new DslRuntimeException($"Unknown --until '{until}'. Use change or stable.");
        var tolerance = (double)command.Number(context, "tolerance", 0);
        var stableFor = TimeSpan.FromSeconds((double)command.Number(context, "stablefor", 2));
        var where = $"{(area is null ? string.Empty : $"area {area.X},{area.Y} {area.Width}x{area.Height} of ")}{(window is null ? "the screen" : $"window {window}")}";

        var deadline = DateTime.UtcNow + timeout;
        TimeSpan Remaining() => deadline > DateTime.UtcNow ? deadline - DateTime.UtcNow : TimeSpan.Zero;

        // The person at the machine sees which part of the screen the task is watching.
        using var mark = highlighter is null ? null : highlighter.Show(await desktop.ResolveScreenAreaAsync(window, area, timeout, ct));
        // At the screen's edges the frame lies inside the watched area: it must be on screen before the first picture.
        if (mark is not null) await Task.Delay(100, ct);
        var reference = await desktop.CaptureScreenAsync(window, area, timeout, ct);
        var unchangedSince = DateTime.UtcNow;
        while (true)
        {
            if (until == "stable" && DateTime.UtcNow - unchangedSince >= stableFor) return (true, $"{where} is stable for {stableFor.TotalSeconds:0.##}s");
            if (DateTime.UtcNow >= deadline) return (false, until == "stable" ? $"{where} is stable for {stableFor.TotalSeconds:0.##}s" : $"{where} changes");
            await Task.Delay(PollInterval, ct);

            var current = await desktop.CaptureScreenAsync(window, area, Remaining(), ct);
            var difference = current.DifferenceFrom(reference);
            if (difference <= tolerance) continue;
            // How much changed tells whether a clock, a cursor or a log on the screen ended the wait (raise --tolerance or mark an area).
            if (until == "change") return (true, $"{where} changes ({difference:0.###}% of the pixels changed, tolerance {tolerance:0.###}%)");
            reference = current;
            unchangedSince = DateTime.UtcNow;
        }
    }

    /// <inheritdoc />
    public async Task<bool> WaitForStateAsync(ScreenTarget target, bool shouldExist, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        switch (target)
        {
            case ScreenTarget.WebElement:
            {
                var web = Web.Target(command, context, webFactory);
                var selector = command.Text(context, "dompath");
                // Shown now: a hidden or missing element is not (states are read without waiting).
                async Task<bool> Shown(string candidate) => await web.GetPropertyAsync(candidate, "visible", TimeSpan.FromSeconds(1), ct) == "true";
                // Appearing also accepts a fallback locator (a changed page).
                var fallbacks = shouldExist ? ElementLocating.Fallbacks(command, context) : [];
                return await PollAsync(
                    async () => await Shown(selector) == shouldExist || (shouldExist && await ElementLocating.FirstExistingAsync(fallbacks, Shown) is not null),
                    timeout,
                    ct);
            }
            case ScreenTarget.DesktopElement:
                return await DesktopElementStateAsync(DesktopParams.Element(command, context), shouldExist, command, context, timeout, ct);
            case ScreenTarget.Image:
            {
                var needle = ImageExecutor.Needle(command, context);
                var minScore = ImageExecutor.MinScore(command, context);
                WindowQuery? window = command.Param("window") is null ? null : DesktopParams.Window(command, context);
                var desktop = Desktop(context);
                async Task<bool> OnScreen()
                {
                    // A picture in a window that is not open is not on the screen (no waiting for the window).
                    if (window is not null && !await desktop.WaitForWindowStateAsync(window, true, TimeSpan.Zero, ct)) return false;
                    return await ImageExecutor.LookAsync(desktop, window, needle, minScore, ct) is not null;
                }
                return await PollAsync(async () => await OnScreen() == shouldExist, timeout, ct);
            }
            default:
                throw new ArgumentOutOfRangeException(nameof(target), target, null);
        }
    }

    /// <summary>Until the desktop element is there (also by a fallback locator) or gone.</summary>
    private async Task<bool> DesktopElementStateAsync(ElementQuery element, bool shouldExist, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken ct)
    {
        var desktop = Desktop(context);
        // Waiting for an element to appear also accepts its fallback locators (a changed window).
        var alternatives = shouldExist ? DesktopParams.Fallbacks(command, context, element.Window) : [];
        async Task<bool> Exists(ElementQuery query) => await desktop.ElementExistsAsync(query, TimeSpan.Zero, ct);
        return await PollAsync(
            async () => await Exists(element) == shouldExist || (shouldExist && await ElementLocating.FirstExistingAsync(alternatives, Exists) is not null),
            timeout,
            ct);
    }

    private IDesktopAutomation Desktop(TaskExecutionContext context) => DesktopParams.Session(context, desktopFactory);

    /// <summary>Checks <paramref name="probe"/> until it holds or the timeout passes (at least once).</summary>
    private static async Task<bool> PollAsync(Func<Task<bool>> probe, TimeSpan timeout, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            if (await probe()) return true;
            if (DateTime.UtcNow >= deadline) return false;
            await Task.Delay(PollInterval, ct);
        }
    }

    /// <summary>True when the wait completes, false when it times out.</summary>
    private static async Task<bool> UntilTimeoutAsync(Task wait)
    {
        try
        {
            await wait;
            return true;
        }
        catch (TimeoutException)
        {
            return false;
        }
    }
}
