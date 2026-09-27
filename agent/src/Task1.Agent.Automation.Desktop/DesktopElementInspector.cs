using System.Diagnostics;
using System.Drawing;
using System.Text;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Definitions;
using FlaUI.UIA3;

namespace Task1.Agent.Automation.Desktop;

/// <summary>The window a picked element belongs to.</summary>
public sealed record InspectedWindow(string Title, string? Path, string ProcessName);

/// <summary>One way to find the element again; <see cref="Unique"/> when it matches only this element in its window.</summary>
public sealed record LocatorCandidate(string By, string Target, bool Unique);

/// <summary>
/// A desktop element as the picker shows and returns it. <see cref="By"/>/<see cref="Target"/> is
/// the recommended locator for <c>desktop --by --target</c>, unique within <see cref="Window"/>;
/// <see cref="Candidates"/> lists every locator found (recommended first, XPath always included).
/// </summary>
public sealed record InspectedElement(
    string By,
    string Target,
    string AutomationId,
    string Name,
    string ClassName,
    string ControlType,
    InspectedWindow Window,
    Rectangle Bounds,
    IReadOnlyList<LocatorCandidate> Candidates);

/// <summary>
/// Finds the element under a screen point and works out how to address it again. Not thread
/// safe: use one instance per thread.
/// </summary>
public sealed class DesktopElementInspector : IDisposable
{
    private readonly UIA3Automation _automation = new();
    private readonly int _ownProcessId = Environment.ProcessId;

    /// <summary>The element at a physical screen point, or null (nothing there, or the picker itself).</summary>
    public AutomationElement? ElementAt(int x, int y)
    {
        try
        {
            var element = _automation.FromPoint(new Point(x, y));
            return element is null || element.Properties.ProcessId.ValueOrDefault == _ownProcessId ? null : element;
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or TimeoutException or UnauthorizedAccessException)
        {
            return null; // elements of elevated or hung apps
        }
    }

    /// <summary>Quick description for the highlight (no uniqueness checks).</summary>
    public static (Rectangle Bounds, string Label) Preview(AutomationElement element)
    {
        var type = ControlTypeName(element);
        var name = element.Properties.Name.ValueOrDefault;
        var id = element.Properties.AutomationId.ValueOrDefault;
        var label = new StringBuilder(type);
        if (!string.IsNullOrEmpty(name)) label.Append($" \"{Shorten(name, 40)}\"");
        if (!string.IsNullOrEmpty(id)) label.Append($"  #{Shorten(id, 30)}");
        return (element.BoundingRectangle, label.ToString());
    }

    /// <summary>Full description with the recommended locator, checked against the window.</summary>
    public InspectedElement Inspect(AutomationElement element)
    {
        var window = TopLevelWindow(element);
        var automationId = element.Properties.AutomationId.ValueOrDefault ?? string.Empty;
        var name = element.Properties.Name.ValueOrDefault ?? string.Empty;
        var className = element.Properties.ClassName.ValueOrDefault ?? string.Empty;

        var candidates = new List<LocatorCandidate>();
        if (element.Equals(window))
        {
            candidates.Add(new LocatorCandidate("xpath", "/", true));
        }
        else
        {
            if (automationId.Length > 0) candidates.Add(new LocatorCandidate("automationid", automationId, IsUnique(window, element, cf => cf.ByAutomationId(automationId))));
            if (name.Length > 0) candidates.Add(new LocatorCandidate("name", name, IsUnique(window, element, cf => cf.ByName(name))));
            if (className.Length > 0) candidates.Add(new LocatorCandidate("classname", className, IsUnique(window, element, cf => cf.ByClassName(className))));
            candidates.Add(new LocatorCandidate("xpath", BuildXPath(window, element), true));
        }

        // Recommended: the first unique one in the order above (the XPath always is).
        var locator = candidates.First(candidate => candidate.Unique);
        var ordered = candidates.Where(candidate => candidate != locator).Prepend(locator).ToList();
        return new InspectedElement(locator.By, locator.Target, automationId, name, className, ControlTypeName(element), DescribeWindow(window), element.BoundingRectangle, ordered);
    }

    /// <summary>The XPath from the element's window (what Inspect falls back to).</summary>
    public string XPathTo(AutomationElement element) => BuildXPath(TopLevelWindow(element), element);

    public void Dispose() => _automation.Dispose();

    private static bool IsUnique(AutomationElement window, AutomationElement element, Func<FlaUI.Core.Conditions.ConditionFactory, FlaUI.Core.Conditions.ConditionBase> condition)
    {
        var matches = window.FindAllDescendants(condition);
        return matches.Length == 1 && matches[0].Equals(element);
    }

    /// <summary>The ancestor directly below the desktop: the window the element lives in.</summary>
    private AutomationElement TopLevelWindow(AutomationElement element)
    {
        var walker = _automation.TreeWalkerFactory.GetControlViewWalker();
        var desktop = _automation.GetDesktop();
        var current = element;
        while (walker.GetParent(current) is { } parent && !parent.Equals(desktop)) current = parent;
        return current;
    }

    /// <summary>
    /// A path from the window, one step per level. Each step names the control type and is made
    /// unique among its siblings by AutomationId, then Name, then position, e.g.
    /// <c>/Pane[@AutomationId='NumberPad']/Button[@Name='Seven']</c>.
    /// </summary>
    private string BuildXPath(AutomationElement window, AutomationElement element)
    {
        var walker = _automation.TreeWalkerFactory.GetControlViewWalker();
        var steps = new List<string>();
        for (var current = element; !current.Equals(window);)
        {
            var parent = walker.GetParent(current);
            if (parent is null) break;
            var type = ControlTypeName(current);
            var sameType = parent.FindAllChildren().Where(child => ControlTypeName(child) == type).ToList();
            var id = current.Properties.AutomationId.ValueOrDefault;
            var name = current.Properties.Name.ValueOrDefault;
            string step;
            if (!string.IsNullOrEmpty(id) && sameType.Count(sibling => sibling.Properties.AutomationId.ValueOrDefault == id) == 1) step = $"{type}[@AutomationId={Literal(id)}]";
            else if (!string.IsNullOrEmpty(name) && sameType.Count(sibling => sibling.Properties.Name.ValueOrDefault == name) == 1) step = $"{type}[@Name={Literal(name)}]";
            else step = sameType.Count > 1 ? $"{type}[{sameType.FindIndex(sibling => sibling.Equals(current)) + 1}]" : type;
            steps.Insert(0, step);
            current = parent;
        }
        return "/" + string.Join('/', steps);
    }

    private static InspectedWindow DescribeWindow(AutomationElement window)
    {
        var processId = window.Properties.ProcessId.ValueOrDefault;
        string processName = string.Empty;
        string? path = null;
        try
        {
            using var process = Process.GetProcessById(processId);
            processName = process.ProcessName;
            path = process.MainModule?.FileName;
        }
        catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or InvalidOperationException or ArgumentException)
        {
            // Elevated or exited process: the title still identifies the window.
        }
        // Store apps are hosted by ApplicationFrameHost: its path would match every store app.
        if (processName.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) path = null;
        return new InspectedWindow(window.Properties.Name.ValueOrDefault ?? string.Empty, path, processName);
    }

    private static string ControlTypeName(AutomationElement element)
    {
        try
        {
            return element.Properties.ControlType.ValueOrDefault.ToString();
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or NotSupportedException)
        {
            return nameof(ControlType.Custom);
        }
    }

    /// <summary>An XPath string literal (FlaUI XPath has no escaping; pick the quote that is absent).</summary>
    private static string Literal(string value) => value.Contains('\'') ? $"\"{value}\"" : $"'{value}'";

    private static string Shorten(string value, int length) => value.Length <= length ? value : value[..(length - 1)] + "…";
}
