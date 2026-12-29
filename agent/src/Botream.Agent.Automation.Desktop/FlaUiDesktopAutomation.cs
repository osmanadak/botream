using System.Diagnostics;
using System.Globalization;
using System.Text.RegularExpressions;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;
using FlaUI.UIA2;
using FlaUI.UIA3;
using Botream.Agent.Core.Input;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Interop;

namespace Botream.Agent.Automation.Desktop;

/// <param name="highlighter">Shows the element or point each action works on; null where there is no desktop to draw on.</param>
public sealed class FlaUiDesktopAutomationFactory(IScreenHighlighter? highlighter = null) : IDesktopAutomationFactory
{
    public IDesktopAutomation Create() => new FlaUiDesktopAutomation(highlighter);
}

/// <summary>
/// FlaUI implementation of <see cref="IDesktopAutomation"/>. Prefers UI Automation
/// patterns (Invoke, Value, Toggle...) over simulated mouse/keyboard input. Windows are found
/// with UIA3; elements with the query's <see cref="DesktopTechnology"/> (UIA3, UIA2, or UIA3 then UIA2).
/// </summary>
public sealed class FlaUiDesktopAutomation(IScreenHighlighter? highlighter = null) : IDesktopAutomation
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(250);
    /// <summary>How long the orange frame stays around the element an action worked on.</summary>
    private static readonly TimeSpan ActionMarkTime = TimeSpan.FromMilliseconds(900);
    private readonly UIA3Automation _automation = new();
    /// <summary>Created on the first UIA2 lookup, so tasks that never need it never load it.</summary>
    private UIA2Automation? _uia2;

    /// <summary>
    /// Shows which element the action works on: the mouse pointer goes there (also when UI Automation
    /// acts without the mouse, e.g. Invoke) and an orange frame surrounds it for a moment. Purely visual;
    /// a problem drawing it never fails the action.
    /// </summary>
    private void Indicate(AutomationElement element, bool movePointer)
    {
        if (highlighter is null) return;
        try
        {
            var bounds = element.BoundingRectangle;
            if (bounds.IsEmpty) return;
            if (movePointer) Mouse.Position = element.TryGetClickablePoint(out var point) ? point : new System.Drawing.Point(bounds.X + bounds.Width / 2, bounds.Y + bounds.Height / 2);
            Mark(new ScreenArea(bounds.X, bounds.Y, bounds.Width, bounds.Height));
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or InvalidOperationException or System.ComponentModel.Win32Exception or FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            // The element changed while we looked at it; the action reports real problems.
        }
    }

    /// <summary>An orange frame around a screen area for a moment.</summary>
    private void Mark(ScreenArea area)
    {
        if (highlighter is null) return;
        IDisposable mark;
        try
        {
            mark = highlighter.Show(area, HighlightStyle.Action);
        }
        catch (Exception exception) when (exception is InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return;
        }
        _ = Task.Delay(ActionMarkTime).ContinueWith(_ => mark.Dispose(), TaskScheduler.Default);
    }

    /// <summary>A small frame around a screen point (mouse commands at positions).</summary>
    private void MarkPoint(System.Drawing.Point point) => Mark(new ScreenArea(point.X - 12, point.Y - 12, 24, 24));

    // ─── Windows ───────────────────────────────────────────────────────

    public async Task<bool> WaitForWindowStateAsync(WindowQuery window, bool shouldExist, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var found = await PollAsync(() => (FindWindow(window) is not null) == shouldExist ? true : (bool?)null, timeout, cancellationToken);
        return found ?? false;
    }

    public async Task<WindowInfo> WaitForWindowAsync(WindowQuery window, TimeSpan timeout, CancellationToken cancellationToken) =>
        Describe(await RequireWindowAsync(window, timeout, cancellationToken));

    public async Task<WindowInfo> LaunchAsync(string path, string? arguments, string? title, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var before = TopLevelWindows().Select(Handle).ToHashSet();
        Process? process;
        try
        {
            process = Process.Start(new ProcessStartInfo(path) { Arguments = arguments ?? string.Empty, UseShellExecute = true });
        }
        catch (System.ComponentModel.Win32Exception exception)
        {
            throw new InvalidOperationException($"Could not start '{path}': {exception.Message}", exception);
        }
        using var started = process;
        var processId = process?.Id;
        var titleRegex = title is null ? null : WildcardRegex(title);

        // A new, titled window of the started process. Other new windows only count when the
        // started process is gone (a launcher handed over, as calc.exe does) or a title was given,
        // so an unrelated window that happens to open meanwhile is never taken.
        var window = await PollAsync(() =>
        {
            var fresh = TopLevelWindows()
                .Where(candidate => !before.Contains(Handle(candidate)) && !string.IsNullOrEmpty(candidate.Properties.Name.ValueOrDefault))
                .Where(candidate => titleRegex is null || titleRegex.IsMatch(candidate.Properties.Name.ValueOrDefault ?? string.Empty))
                .ToList();
            var own = fresh.FirstOrDefault(candidate => candidate.Properties.ProcessId.ValueOrDefault == processId);
            if (own is not null) return own;
            var handedOver = started is null || HasExited(started) || titleRegex is not null;
            return handedOver ? fresh.FirstOrDefault() : null;
        }, timeout, cancellationToken);
        return window is null
            ? throw new TimeoutException($"'{path}' did not open a window{(title is null ? string.Empty : $" titled '{title}'")} within {timeout.TotalSeconds:0.#}s")
            : Describe(window);
    }

    public async Task WindowActionAsync(WindowQuery query, WindowAction action, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var window = (await RequireWindowAsync(query, timeout, cancellationToken)).AsWindow();
        await RetryTransientAsync(() => ApplyWindowAction(window, action), cancellationToken);
    }

    /// <summary>
    /// UI Automation calls on a window that is still being created (or re-laid out) sometimes fail
    /// with a transient COM error; a short retry makes window actions right after open reliable.
    /// </summary>
    private static async Task RetryTransientAsync(Action action, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                action();
                return;
            }
            catch (System.Runtime.InteropServices.COMException) when (attempt < 4)
            {
                await Task.Delay(200 * attempt, cancellationToken);
            }
        }
    }

    /// <summary>
    /// The window an element action works in, in front (restored when minimized), so the person
    /// watching sees the step; UI Automation itself would act in a window behind others too.
    /// </summary>
    private void ActivateWindowOf(WindowQuery query)
    {
        try
        {
            if (FindWindow(query) is { } window) Foreground.Activate(window.Properties.NativeWindowHandle.ValueOrDefault);
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            // The window is going away; the action reports real problems.
        }
    }

    /// <summary>FlaUI's SetForeground, with the foreground-lock workaround when Windows refuses it.</summary>
    private static void BringToFront(Window window)
    {
        window.SetForeground();
        Foreground.Bring(window.Properties.NativeWindowHandle.ValueOrDefault);
    }

    private static void ApplyWindowAction(Window window, WindowAction action)
    {
        switch (action)
        {
            case WindowAction.Activate:
                if (VisualState(window) == WindowVisualState.Minimized) SetVisualState(window, WindowVisualState.Normal);
                BringToFront(window);
                break;
            case WindowAction.Close:
                window.Close();
                break;
            case WindowAction.Maximize:
                SetVisualState(window, WindowVisualState.Maximized);
                break;
            case WindowAction.Minimize:
                SetVisualState(window, WindowVisualState.Minimized);
                break;
            case WindowAction.Restore:
                SetVisualState(window, WindowVisualState.Normal);
                break;
        }
    }

    public async Task ResizeWindowAsync(WindowQuery query, int width, int height, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var window = await RequireWindowAsync(query, timeout, cancellationToken);
        await RetryTransientAsync(() =>
        {
            SetVisualState(window.AsWindow(), WindowVisualState.Normal);
            window.Patterns.Transform.Pattern.Resize(width, height);
        }, cancellationToken);
    }

    public async Task MoveWindowAsync(WindowQuery query, int x, int y, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var window = await RequireWindowAsync(query, timeout, cancellationToken);
        await RetryTransientAsync(() =>
        {
            SetVisualState(window.AsWindow(), WindowVisualState.Normal);
            window.Patterns.Transform.Pattern.Move(x, y);
        }, cancellationToken);
    }

    public Task<IReadOnlyList<WindowInfo>> ListWindowsAsync(CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<WindowInfo>>(TopLevelWindows().Where(window => !string.IsNullOrEmpty(window.Name)).Select(Describe).ToList());

    // ─── Elements ──────────────────────────────────────────────────────

    public async Task ElementActionAsync(ElementQuery query, ElementAction action, string? value, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = await RequireElementAsync(query, timeout, cancellationToken);
        if (action != ElementAction.WaitFor)
        {
            ActivateWindowOf(query.Window);
            Indicate(element, movePointer: action != ElementAction.ScrollTo);
        }
        Uia2Proxies.For(element, () => Act(element, action, value));
    }

    private static void Act(AutomationElement element, ElementAction action, string? value)
    {
        switch (action)
        {
            case ElementAction.WaitFor:
                return;
            case ElementAction.Click:
                if (element.Patterns.Invoke.IsSupported) element.Patterns.Invoke.Pattern.Invoke();
                else element.Click();
                break;
            case ElementAction.DoubleClick:
                element.DoubleClick();
                break;
            case ElementAction.RightClick:
                element.RightClick();
                break;
            case ElementAction.Type:
                SetText(element, value ?? string.Empty);
                break;
            case ElementAction.Clear:
                SetText(element, string.Empty);
                break;
            case ElementAction.Select:
                Select(element, value ?? throw new ArgumentException("Select needs a value"));
                break;
            case ElementAction.Check:
            case ElementAction.Uncheck:
                SetToggle(element, action == ElementAction.Check);
                break;
            case ElementAction.Hover:
                Mouse.MoveTo(element.GetClickablePoint());
                break;
            case ElementAction.Focus:
                element.Focus();
                break;
            case ElementAction.ExpandCollapse:
                var expandCollapse = element.Patterns.ExpandCollapse.Pattern;
                if (expandCollapse.ExpandCollapseState.Value == ExpandCollapseState.Expanded) expandCollapse.Collapse();
                else expandCollapse.Expand();
                break;
            case ElementAction.ScrollTo:
                element.Patterns.ScrollItem.Pattern.ScrollIntoView();
                break;
        }
    }

    public async Task<string?> GetElementPropertyAsync(ElementQuery query, string property, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = await RequireElementAsync(query, timeout, cancellationToken);
        return Uia2Proxies.For(element, () => ReadProperty(element, property));
    }

    private static string? ReadProperty(AutomationElement element, string property)
    {
        var p = element.Properties;
        return property.ToLowerInvariant() switch
        {
            "value" => element.Patterns.Value.IsSupported ? element.Patterns.Value.Pattern.Value.ValueOrDefault : p.Name.ValueOrDefault,
            "name" or "text" => p.Name.ValueOrDefault,
            "automationid" => p.AutomationId.ValueOrDefault,
            "classname" => p.ClassName.ValueOrDefault,
            "controltype" => p.ControlType.ValueOrDefault.ToString(),
            "isenabled" => p.IsEnabled.ValueOrDefault ? "true" : "false",
            "isoffscreen" => p.IsOffscreen.ValueOrDefault ? "true" : "false",
            "ischecked" => element.Patterns.Toggle.IsSupported && element.Patterns.Toggle.Pattern.ToggleState.Value == ToggleState.On ? "true" : "false",
            "helptext" => p.HelpText.ValueOrDefault,
            "isvisible" => p.IsOffscreen.ValueOrDefault ? "false" : "true",
            "frameworkid" => p.FrameworkId.ValueOrDefault,
            "processid" => p.ProcessId.ValueOrDefault.ToString(CultureInfo.InvariantCulture),
            "selectedtext" => SelectedText(element),
            // Screen pixels.
            "x" => p.BoundingRectangle.ValueOrDefault.X.ToString(CultureInfo.InvariantCulture),
            "y" => p.BoundingRectangle.ValueOrDefault.Y.ToString(CultureInfo.InvariantCulture),
            "width" => p.BoundingRectangle.ValueOrDefault.Width.ToString(CultureInfo.InvariantCulture),
            "height" => p.BoundingRectangle.ValueOrDefault.Height.ToString(CultureInfo.InvariantCulture),
            _ => throw new ArgumentException($"Unknown desktop property '{property}'"),
        };
    }

    /// <summary>The names of a list's or combo box's selected items (comma separated), else the element's value.</summary>
    private static string? SelectedText(AutomationElement element)
    {
        if (element.Patterns.Selection.IsSupported)
        {
            var selected = element.Patterns.Selection.Pattern.Selection.ValueOrDefault ?? [];
            return string.Join(", ", selected.Select(item => item.Properties.Name.ValueOrDefault));
        }
        return element.Patterns.Value.IsSupported ? element.Patterns.Value.Pattern.Value.ValueOrDefault : null;
    }

    public async Task SetElementPropertyAsync(ElementQuery query, string property, string value, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (!property.Equals("value", StringComparison.OrdinalIgnoreCase)) throw new ArgumentException($"Only 'value' can be set on desktop elements, not '{property}'");
        var element = await RequireElementAsync(query, timeout, cancellationToken);
        ActivateWindowOf(query.Window);
        Uia2Proxies.For(element, () => SetText(element, value));
    }

    public async Task<bool> ElementExistsAsync(ElementQuery query, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var window = await PollAsync(() => FindWindow(query.Window), timeout, cancellationToken);
        return window is not null && FindElement(window, query) is not null;
    }

    public async Task<ElementQuery> ResolveNearAsync(ElementQuery query, ElementQuery anchor, AnchorPosition position, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var anchorElement = await RequireElementAsync(anchor, timeout, cancellationToken);
        var anchorBounds = anchorElement.BoundingRectangle;
        // The same XPath both lists the matches and, indexed, names the chosen one.
        var xpath = AsXPath(query);
        var fallback = Uia2Fallback(timeout);
        var hit = await PollAsync(
            () => FindWindow(query.Window) is { } window ? InTrees(window, query.Technology, root => root.FindAllByXPath(xpath), fallback()) : null,
            timeout,
            cancellationToken)
            ?? throw new TimeoutException($"No element with {query.By.ToString().ToLowerInvariant()} '{query.Target}' in window {query.Window} (waited {timeout.TotalSeconds:0.#}s)");
        var matches = hit.Result;

        var boxes = matches.Select(match =>
        {
            var bounds = match.BoundingRectangle;
            return bounds.IsEmpty ? null : ((double, double, double, double)?)(bounds.X, bounds.Y, bounds.Width, bounds.Height);
        }).ToList();
        var picked = AnchorMath.Pick(position, (anchorBounds.X, anchorBounds.Y, anchorBounds.Width, anchorBounds.Height), boxes);
        if (picked < 0) throw new InvalidOperationException($"None of the {matches.Length} elements matching '{query.Target}' lies {position.ToString().ToLowerInvariant()} the anchor '{anchor.Target}'");
        // The index counts in the tree the matches came from, so the query keeps that tree.
        return query with { By = ElementLocator.XPath, Target = $"({xpath})[{picked + 1}]", Technology = hit.Tree };
    }

    public async Task<IReadOnlyList<ElementCandidate>> FindCandidatesAsync(WindowQuery window, string? controlType, DesktopTechnology technology, TimeSpan timeout, CancellationToken cancellationToken)
    {
        // The same XPath lists the elements and, indexed, names each one.
        var xpath = controlType is { Length: > 0 } && controlType.All(char.IsLetter) ? $"//{controlType}" : "//*";
        var found = await PollAsync(() => FindWindow(window), timeout, cancellationToken)
            ?? throw new TimeoutException($"Window {window} not found (waited {timeout.TotalSeconds:0.#}s)");
        var candidates = new List<ElementCandidate>();
        var elements = InTrees(found, technology, root => root.FindAllByXPath(xpath))?.Result ?? [];
        for (var i = 0; i < elements.Length && candidates.Count < MaxCandidates; i++)
        {
            if (ReadProperties(elements[i]) is { } properties) candidates.Add(new ElementCandidate($"({xpath})[{i + 1}]", properties));
        }
        return candidates;
    }

    public Task<IReadOnlyDictionary<string, string>?> ReadElementPropertiesAsync(ElementQuery query, CancellationToken cancellationToken) =>
        Task.FromResult(FindWindow(query.Window) is { } window && FindElement(window, query) is { } element ? ReadProperties(element) : null);

    /// <summary>The object properties the inspector captures; null when the element went away while it was read.</summary>
    private static IReadOnlyDictionary<string, string>? ReadProperties(AutomationElement element)
    {
        try
        {
            var p = element.Properties;
            var properties = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["controltype"] = p.ControlType.ValueOrDefault.ToString(),
            };
            void Add(string name, string? value)
            {
                if (!string.IsNullOrEmpty(value)) properties[name] = value;
            }
            Add("automationid", p.AutomationId.ValueOrDefault);
            Add("name", p.Name.ValueOrDefault);
            Add("classname", p.ClassName.ValueOrDefault);
            Add("helptext", p.HelpText.ValueOrDefault);
            return properties;
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or FlaUI.Core.Exceptions.ElementNotAvailableException)
        {
            return null;
        }
    }

    private const int MaxCandidates = 3000;

    /// <summary>The query as an XPath over the window's UI Automation tree.</summary>
    private static string AsXPath(ElementQuery query) => query.By switch
    {
        ElementLocator.XPath => query.Target,
        ElementLocator.AutomationId => $"//*[@AutomationId={XPathLiteral(query.Target)}]",
        ElementLocator.Name => $"//*[@Name={XPathLiteral(query.Target)}]",
        ElementLocator.ClassName => $"//*[@ClassName={XPathLiteral(query.Target)}]",
        _ => throw new ArgumentException("An anchor cannot be combined with --by:index; use automationid, name, classname or xpath"),
    };

    private static string XPathLiteral(string value) =>
        !value.Contains('"') ? $"\"{value}\"" : !value.Contains('\'') ? $"'{value}'" : "concat(" + string.Join(", '\"', ", value.Split('"').Select(part => $"\"{part}\"")) + ")";

    public async Task<IReadOnlyList<ElementInfo>> GetChildrenAsync(ElementQuery query, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var element = await RequireElementAsync(query, timeout, cancellationToken);
        return Uia2Proxies.For(element, () => element.FindAllChildren().Select(child => new ElementInfo(
            child.Properties.Name.ValueOrDefault ?? string.Empty,
            child.Properties.AutomationId.ValueOrDefault ?? string.Empty,
            child.Properties.ClassName.ValueOrDefault ?? string.Empty,
            child.Properties.ControlType.ValueOrDefault.ToString())).ToList());
    }

    // ─── Keyboard ──────────────────────────────────────────────────────

    public async Task SendKeysAsync(WindowQuery query, IReadOnlyList<KeyToken> keys, TimeSpan interval, bool activate, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var window = await RequireWindowAsync(query, timeout, cancellationToken);
        if (activate)
        {
            BringToFront(window.AsWindow());
            await Task.Delay(150, cancellationToken); // let the window take focus
        }
        // Where the keys go: the element with the keyboard focus.
        if (highlighter is not null)
        {
            try
            {
                if (_automation.FocusedElement() is { } focused) Indicate(focused, movePointer: false);
            }
            catch (System.Runtime.InteropServices.COMException)
            {
                // No readable focus (an elevated window): the keys still go there.
            }
        }

        foreach (var token in keys)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (token.Text is { } text)
            {
                if (interval <= TimeSpan.Zero) Keyboard.Type(text);
                else
                {
                    foreach (var character in text)
                    {
                        Keyboard.Type(character);
                        await Task.Delay(interval, cancellationToken);
                    }
                }
                continue;
            }

            var combination = token.Modifiers.Select(ToVirtualKey).Append(ToVirtualKey(token.Key!)).ToArray();
            if (combination.Length == 1) Keyboard.Type(combination[0]);
            else Keyboard.TypeSimultaneously(combination);
            if (interval > TimeSpan.Zero) await Task.Delay(interval, cancellationToken);
        }
        Wait.UntilInputIsProcessed();
    }

    // ─── Mouse ─────────────────────────────────────────────────────────

    public async Task MouseAsync(WindowQuery? query, MouseRequest request, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var origin = await MouseOriginAsync(query, activate: true, timeout, cancellationToken);
        System.Drawing.Point? At(int? x, int? y) => x is null || y is null ? null : new System.Drawing.Point(origin.X + x.Value, origin.Y + y.Value);
        var point = At(request.X, request.Y);
        if (point is { } shown) MarkPoint(shown);
        if (request.Action == MouseAction.Drag && At(request.ToX, request.ToY) is { } dropAt) MarkPoint(dropAt);
        System.Drawing.Point Required() => point ?? throw new ArgumentException($"Mouse {request.Action} needs a position (x and y)");

        switch (request.Action)
        {
            case MouseAction.Move:
                Mouse.MoveTo(Required());
                break;
            case MouseAction.Click:
                Click(point, MouseButton.Left);
                break;
            case MouseAction.RightClick:
                Click(point, MouseButton.Right);
                break;
            case MouseAction.MiddleClick:
                Click(point, MouseButton.Middle);
                break;
            case MouseAction.DoubleClick:
                if (point is { } target) Mouse.DoubleClick(target, MouseButton.Left);
                else Mouse.DoubleClick(MouseButton.Left);
                break;
            case MouseAction.Drag:
                Mouse.Drag(Required(), At(request.ToX, request.ToY) ?? throw new ArgumentException("Mouse Drag needs a destination (tox and toy)"), MouseButton.Left);
                break;
            case MouseAction.Scroll:
                if (point is { } over) Mouse.MoveTo(over);
                Mouse.Scroll(request.Amount);
                break;
        }
        Wait.UntilInputIsProcessed();
    }

    public async Task<(int X, int Y)> GetMousePositionAsync(WindowQuery? query, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var origin = await MouseOriginAsync(query, activate: false, timeout, cancellationToken);
        var position = Mouse.Position;
        return (position.X - origin.X, position.Y - origin.Y);
    }

    private static void Click(System.Drawing.Point? point, MouseButton button)
    {
        if (point is { } target) Mouse.Click(target, button);
        else Mouse.Click(button);
    }

    /// <summary>The screen position mouse coordinates are counted from: the window's top-left corner, or the screen's.</summary>
    private async Task<System.Drawing.Point> MouseOriginAsync(WindowQuery? query, bool activate, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (query is null) return System.Drawing.Point.Empty;
        var window = await RequireWindowAsync(query, timeout, cancellationToken);
        if (activate)
        {
            BringToFront(window.AsWindow());
            await Task.Delay(150, cancellationToken); // let the window come to the front
        }
        return window.BoundingRectangle.Location;
    }

    // ─── Screen ────────────────────────────────────────────────────────

    public async Task<ScreenSnapshot> CaptureScreenAsync(WindowQuery? query, ScreenArea? area, TimeSpan timeout, CancellationToken cancellationToken) =>
        ScreenCapture.Capture(await ScreenBoundsAsync(query, area, activate: false, timeout, cancellationToken));

    public async Task<ScreenArea> ResolveScreenAreaAsync(WindowQuery? query, ScreenArea? area, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var bounds = await ScreenBoundsAsync(query, area, activate: false, timeout, cancellationToken);
        return new ScreenArea(bounds.X, bounds.Y, bounds.Width, bounds.Height);
    }

    public async Task SaveScreenshotAsync(WindowQuery? query, ScreenArea? area, string path, TimeSpan timeout, CancellationToken cancellationToken) =>
        ScreenCapture.Save(await ScreenBoundsAsync(query, area, activate: true, timeout, cancellationToken), path);

    /// <summary>The screen rectangle of a window, of the whole screen, or of an area of either.</summary>
    private async Task<System.Drawing.Rectangle> ScreenBoundsAsync(WindowQuery? query, ScreenArea? area, bool activate, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (query is null) return area is null ? ScreenCapture.VirtualScreen() : new(area.X, area.Y, area.Width, area.Height);

        var window = await RequireWindowAsync(query, timeout, cancellationToken);
        if (activate)
        {
            // A picture shows what is on the screen: a covered window would show the windows over it.
            BringToFront(window.AsWindow());
            await Task.Delay(300, cancellationToken);
        }
        var windowBounds = window.BoundingRectangle;
        return area is null
            ? windowBounds
            : System.Drawing.Rectangle.Intersect(windowBounds, new(windowBounds.X + area.X, windowBounds.Y + area.Y, area.Width, area.Height));
    }

    private static VirtualKeyShort ToVirtualKey(string key) => key switch
    {
        "ENTER" => VirtualKeyShort.RETURN,
        "TAB" => VirtualKeyShort.TAB,
        "ESC" => VirtualKeyShort.ESCAPE,
        "SPACE" => VirtualKeyShort.SPACE,
        "BACKSPACE" => VirtualKeyShort.BACK,
        "DELETE" => VirtualKeyShort.DELETE,
        "INSERT" => VirtualKeyShort.INSERT,
        "HOME" => VirtualKeyShort.HOME,
        "END" => VirtualKeyShort.END,
        "PAGEUP" => VirtualKeyShort.PRIOR,
        "PAGEDOWN" => VirtualKeyShort.NEXT,
        "UP" => VirtualKeyShort.UP,
        "DOWN" => VirtualKeyShort.DOWN,
        "LEFT" => VirtualKeyShort.LEFT,
        "RIGHT" => VirtualKeyShort.RIGHT,
        "CAPSLOCK" => VirtualKeyShort.CAPITAL,
        "NUMLOCK" => VirtualKeyShort.NUMLOCK,
        "SCROLLLOCK" => VirtualKeyShort.SCROLL,
        "PRINTSCREEN" => VirtualKeyShort.SNAPSHOT,
        "PAUSE" => VirtualKeyShort.PAUSE,
        "APPS" => VirtualKeyShort.APPS,
        "CTRL" => VirtualKeyShort.CONTROL,
        "ALT" => VirtualKeyShort.ALT,
        "SHIFT" => VirtualKeyShort.SHIFT,
        "WIN" => VirtualKeyShort.LWIN,
        _ when key.Length > 1 && key[0] == 'F' => Enum.Parse<VirtualKeyShort>(key),
        _ when key.Length == 1 => Enum.Parse<VirtualKeyShort>($"KEY_{key}"),
        _ => throw new ArgumentException($"Unsupported key '{key}'"),
    };

    // ─── Lookup helpers ────────────────────────────────────────────────

    private AutomationElement[] TopLevelWindows() => _automation.GetDesktop().FindAllChildren();

    private static bool HasExited(Process process)
    {
        try
        {
            return process.HasExited;
        }
        catch (InvalidOperationException)
        {
            return true;
        }
    }

    private static long Handle(AutomationElement window) => window.Properties.NativeWindowHandle.ValueOrDefault.ToInt64();

    private AutomationElement? FindWindow(WindowQuery query)
    {
        if (query.Handle is { } handle) return TopLevelWindows().FirstOrDefault(window => Handle(window) == handle);
        var title = query.Title is null ? null : WildcardRegex(query.Title);
        foreach (var window in TopLevelWindows())
        {
            if (title is not null && !title.IsMatch(window.Properties.Name.ValueOrDefault ?? string.Empty)) continue;
            if (query.Path is not null && !PathMatches(window, query.Path)) continue;
            return window;
        }
        return null;
    }

    private static bool PathMatches(AutomationElement window, string pattern)
    {
        var path = ProcessPath(window.Properties.ProcessId.ValueOrDefault);
        if (path is null) return false;
        var candidate = pattern.Contains('\\') ? path : System.IO.Path.GetFileName(path);
        return WildcardRegex(pattern).IsMatch(candidate);
    }

    private static string? ProcessPath(int processId)
    {
        try
        {
            using var process = Process.GetProcessById(processId);
            return process.MainModule?.FileName;
        }
        catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or InvalidOperationException or ArgumentException)
        {
            return null; // elevated or exited process
        }
    }

    /// <summary>The element in the window (a UIA3 window), searched in the tree(s) of the query's technology.</summary>
    private AutomationElement? FindElement(AutomationElement window, ElementQuery query, bool uia2Fallback = true) =>
        InTrees(window, query.Technology, root => FindElementUnder(root, query), uia2Fallback)?.Result;

    /// <summary>
    /// How long a waiting auto lookup searches UIA3 alone before it also tries UIA2. A window that
    /// has just opened may not show its elements to UIA3 yet; taking UIA2's copy then would lose
    /// UIA3's richer patterns (e.g. Value on a Notepad document).
    /// </summary>
    private static readonly TimeSpan Uia2Grace = TimeSpan.FromSeconds(1);

    /// <summary>For a poll that waits up to <paramref name="timeout"/>: whether auto may fall back to UIA2 yet (after the grace, or on the last try).</summary>
    private static Func<bool> Uia2Fallback(TimeSpan timeout)
    {
        var started = DateTime.UtcNow;
        var grace = timeout < Uia2Grace ? timeout : Uia2Grace;
        return () => DateTime.UtcNow - started >= grace;
    }

    private static AutomationElement? FindElementUnder(AutomationElement root, ElementQuery query) => query.By switch
    {
        ElementLocator.AutomationId => root.FindFirstDescendant(cf => cf.ByAutomationId(query.Target)),
        ElementLocator.Name => root.FindFirstDescendant(cf => cf.ByName(query.Target)),
        ElementLocator.ClassName => root.FindFirstDescendant(cf => cf.ByClassName(query.Target)),
        ElementLocator.XPath => root.FindFirstByXPath(query.Target),
        ElementLocator.Index => int.TryParse(query.Target, out var index) && index >= 0
            ? root.FindAllDescendants().ElementAtOrDefault(index)
            : throw new ArgumentException($"Index '{query.Target}' is not a non-negative number"),
        _ => null,
    };

    /// <summary>What a search found and the tree (UIA3 or UIA2) it found it in.</summary>
    private sealed record Hit<T>(T Result, DesktopTechnology Tree);

    /// <summary>The trees a technology searches, in order.</summary>
    private static DesktopTechnology[] Trees(DesktopTechnology technology) => technology switch
    {
        DesktopTechnology.Uia3 => [DesktopTechnology.Uia3],
        DesktopTechnology.Uia2 => [DesktopTechnology.Uia2],
        _ => [DesktopTechnology.Uia3, DesktopTechnology.Uia2],
    };

    /// <summary>
    /// Runs <paramref name="search"/> from the window's root in each tree of the technology and
    /// returns the first result (an empty array counts as nothing). With auto, a UIA2 failure
    /// counts as nothing found, so it never hides UIA3's answer, and <paramref name="uia2Fallback"/>
    /// false skips UIA2 for now.
    /// </summary>
    private Hit<T>? InTrees<T>(AutomationElement window, DesktopTechnology technology, Func<AutomationElement, T?> search, bool uia2Fallback = true) where T : class
    {
        foreach (var tree in Trees(technology))
        {
            if (tree == DesktopTechnology.Uia2 && technology == DesktopTechnology.Auto && !uia2Fallback) break;
            T? result;
            if (tree == DesktopTechnology.Uia3)
            {
                result = search(window);
            }
            else
            {
                try
                {
                    result = Uia2Proxies.Use(() => Uia2Root(window) is { } root ? search(root) : null);
                }
                catch (Exception exception) when (technology == DesktopTechnology.Auto && IsAutomationFailure(exception))
                {
                    result = null;
                }
            }
            if (result is not null && result is not Array { Length: 0 }) return new Hit<T>(result, tree);
        }
        return null;
    }

    /// <summary>The window in the UIA2 tree (by its window handle); null when it cannot be read (closed meanwhile).</summary>
    private AutomationElement? Uia2Root(AutomationElement window)
    {
        try
        {
            var handle = window.Properties.NativeWindowHandle.ValueOrDefault;
            if (handle == IntPtr.Zero) return null;
            _uia2 ??= new UIA2Automation();
            return _uia2.FromHandle(handle);
        }
        catch (Exception exception) when (IsAutomationFailure(exception))
        {
            return null;
        }
    }

    private static bool IsAutomationFailure(Exception exception) =>
        exception is System.Runtime.InteropServices.COMException or InvalidOperationException or TimeoutException or UnauthorizedAccessException
            or FlaUI.Core.Exceptions.ElementNotAvailableException or FlaUI.Core.Exceptions.PropertyNotSupportedException;

    private async Task<AutomationElement> RequireWindowAsync(WindowQuery query, TimeSpan timeout, CancellationToken cancellationToken)
    {
        // A pinned window that is gone never comes back: fail at once instead of waiting.
        if (query.Handle is not null && FindWindow(query) is null) throw ClosedWindow(query);
        return await PollAsync(() => FindWindow(query), timeout, cancellationToken)
            ?? throw new TimeoutException($"No window matches {query} (waited {timeout.TotalSeconds:0.#}s)");
    }

    private async Task<AutomationElement> RequireElementAsync(ElementQuery query, TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (query.Window.Handle is not null && FindWindow(query.Window) is null) throw ClosedWindow(query.Window);
        var fallback = Uia2Fallback(timeout);
        return await PollAsync(() => FindWindow(query.Window) is { } window ? FindElement(window, query, fallback()) : null, timeout, cancellationToken)
            ?? throw new TimeoutException($"No element with {query.By.ToString().ToLowerInvariant()} '{query.Target}' in window {query.Window} (waited {timeout.TotalSeconds:0.#}s)");
    }

    private static InvalidOperationException ClosedWindow(WindowQuery query) =>
        new($"The window {(query.Title is null ? string.Empty : $"'{query.Title}' ")}has been closed");

    /// <summary>Calls <paramref name="probe"/> until it returns a value or the timeout passes (at least once).</summary>
    private static async Task<T?> PollAsync<T>(Func<T?> probe, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (true)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var result = probe();
            if (result is not null || DateTime.UtcNow >= deadline) return result;
            await Task.Delay(PollInterval, cancellationToken);
        }
    }

    public static Regex WildcardRegex(string pattern) =>
        new("^" + Regex.Escape(pattern).Replace("\\*", ".*").Replace("\\?", ".") + "$", RegexOptions.IgnoreCase | RegexOptions.Singleline);

    private static WindowInfo Describe(AutomationElement window)
    {
        var bounds = window.BoundingRectangle;
        var state = window.Patterns.Window.PatternOrDefault?.WindowVisualState.ValueOrDefault;
        var processId = window.Properties.ProcessId.ValueOrDefault;
        return new WindowInfo(window.Properties.Name.ValueOrDefault ?? string.Empty, ProcessPath(processId), processId,
            bounds.X, bounds.Y, bounds.Width, bounds.Height, state == WindowVisualState.Minimized, state == WindowVisualState.Maximized, Handle(window));
    }

    private static WindowVisualState? VisualState(Window window) => window.Patterns.Window.PatternOrDefault?.WindowVisualState.ValueOrDefault;

    private static void SetVisualState(Window window, WindowVisualState state) =>
        (window.Patterns.Window.PatternOrDefault ?? throw new InvalidOperationException("The window cannot be minimized/maximized"))
            .SetWindowVisualState(state);

    /// <summary>Uses the Value pattern when available; otherwise focuses and types (replacing the text).</summary>
    private static void SetText(AutomationElement element, string text)
    {
        if (element.Patterns.Value.IsSupported && !element.Patterns.Value.Pattern.IsReadOnly.ValueOrDefault)
        {
            element.Patterns.Value.Pattern.SetValue(text);
            return;
        }
        element.Focus();
        Keyboard.TypeSimultaneously(VirtualKeyShort.CONTROL, VirtualKeyShort.KEY_A);
        if (text.Length == 0) Keyboard.Type(VirtualKeyShort.DELETE);
        else Keyboard.Type(text);
    }

    private static void SetToggle(AutomationElement element, bool on)
    {
        var toggle = element.Patterns.Toggle.Pattern;
        for (var i = 0; i < 3 && (toggle.ToggleState.Value == ToggleState.On) != on; i++) toggle.Toggle();
    }

    private static void Select(AutomationElement element, string value)
    {
        if (element.Properties.ControlType.ValueOrDefault == ControlType.ComboBox)
        {
            element.AsComboBox().Select(value);
            return;
        }
        var item = element.FindFirstDescendant(cf => cf.ByName(value))
            ?? throw new InvalidOperationException($"Item '{value}' not found");
        if (item.Patterns.SelectionItem.IsSupported) item.Patterns.SelectionItem.Pattern.Select();
        else item.Click();
    }

    public void Dispose()
    {
        _automation.Dispose();
        _uia2?.Dispose();
    }
}
