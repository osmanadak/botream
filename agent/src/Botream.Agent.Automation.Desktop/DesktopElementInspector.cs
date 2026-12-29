using System.Diagnostics;
using System.Drawing;
using System.Text;
using FlaUI.Core;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Definitions;
using FlaUI.UIA2;
using FlaUI.UIA3;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Desktop;

/// <summary>The window a picked element belongs to.</summary>
public sealed record InspectedWindow(string Title, string? Path, string ProcessName);

/// <summary>One way to find the element again; <see cref="Unique"/> when it matches only this element in its window.</summary>
public sealed record LocatorCandidate(string By, string Target, bool Unique);

/// <summary>An object property for the IDE's properties table; <see cref="Use"/> marks the default choice.</summary>
public sealed record InspectedProperty(string Name, string Value, bool Use);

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
    IReadOnlyList<LocatorCandidate> Candidates)
{
    /// <summary>Object properties (see element-properties.ts in @botream/shared); empty for the window itself.</summary>
    public IReadOnlyList<InspectedProperty> Properties { get; init; } = [];

    /// <summary>The window's bounds on the screen (physical pixels), for the screenshot.</summary>
    public Rectangle WindowBounds { get; init; }

    /// <summary>The UI Automation tree the element was read from: <c>uia3</c> or <c>uia2</c> (never auto).</summary>
    public string Technology { get; init; } = "uia3";
}

/// <summary>
/// Finds the element under a screen point and works out how to address it again. Not thread
/// safe: use one instance per thread.
/// </summary>
/// <param name="technology">
/// The tree elements are read from: UIA3, UIA2, or (auto) UIA3 unless the element there has
/// neither AutomationId nor Name and the UIA2 element at the same point has one.
/// </param>
public sealed class DesktopElementInspector(DesktopTechnology technology = DesktopTechnology.Auto) : IDisposable
{
    private readonly UIA3Automation _automation = new();
    /// <summary>Created on the first UIA2 read.</summary>
    private UIA2Automation? _uia2;
    private readonly int _ownProcessId = Environment.ProcessId;

    private UIA2Automation Uia2 => _uia2 ??= new UIA2Automation();

    /// <summary>The element at a physical screen point, or null (nothing there, or the picker itself).</summary>
    public AutomationElement? ElementAt(int x, int y)
    {
        switch (technology)
        {
            case DesktopTechnology.Uia3:
                return ElementAt(_automation, x, y);
            case DesktopTechnology.Uia2:
                return Uia2Proxies.Use(() => ElementAt(Uia2, x, y));
            default:
                var element = ElementAt(_automation, x, y);
                if (element is not null && Identifies(element)) return element;
                // Owner-drawn and legacy controls often show nothing to UIA3 that UIA2 can name.
                var legacy = Uia2Proxies.Use(() => ElementAt(Uia2, x, y) is { } found && Identifies(found) ? found : null);
                return legacy ?? element;
        }
    }

    private AutomationElement? ElementAt(AutomationBase automation, int x, int y)
    {
        try
        {
            var element = automation.FromPoint(new Point(x, y));
            return element is null || element.Properties.ProcessId.ValueOrDefault == _ownProcessId ? null : element;
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or TimeoutException or UnauthorizedAccessException
            or InvalidOperationException or FlaUI.Core.Exceptions.ElementNotAvailableException or FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            return null; // elements of elevated or hung apps
        }
    }

    /// <summary>True when the element has an AutomationId or a Name to be found by.</summary>
    private static bool Identifies(AutomationElement element)
    {
        try
        {
            return !string.IsNullOrEmpty(element.Properties.AutomationId.ValueOrDefault) || !string.IsNullOrEmpty(element.Properties.Name.ValueOrDefault);
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or InvalidOperationException or FlaUI.Core.Exceptions.ElementNotAvailableException)
        {
            return false;
        }
    }

    /// <summary>The tree an element belongs to: <c>uia2</c> or <c>uia3</c>.</summary>
    public static string TechnologyOf(AutomationElement element) => element.Automation is UIA2Automation ? "uia2" : "uia3";

    /// <summary>Quick description for the highlight (no uniqueness checks).</summary>
    public static (Rectangle Bounds, string Label) Preview(AutomationElement element) => Uia2Proxies.For(element, () => PreviewInTree(element));

    private static (Rectangle Bounds, string Label) PreviewInTree(AutomationElement element)
    {
        var type = ControlTypeName(element);
        var name = element.Properties.Name.ValueOrDefault;
        var id = element.Properties.AutomationId.ValueOrDefault;
        var label = new StringBuilder(type);
        if (!string.IsNullOrEmpty(name)) label.Append($" \"{Shorten(name, 40)}\"");
        if (!string.IsNullOrEmpty(id)) label.Append($"  #{Shorten(id, 30)}");
        return (element.BoundingRectangle, label.ToString());
    }

    /// <summary>Full description with the recommended locator, checked against the window (in the element's own tree).</summary>
    public InspectedElement Inspect(AutomationElement element) => Uia2Proxies.For(element, () => InspectInTree(element));

    private static InspectedElement InspectInTree(AutomationElement element)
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
        return new InspectedElement(locator.By, locator.Target, automationId, name, className, ControlTypeName(element), DescribeWindow(window), element.BoundingRectangle, ordered)
        {
            Properties = element.Equals(window) ? [] : BuildProperties(window, element, automationId, name, className),
            WindowBounds = window.BoundingRectangle,
            Technology = TechnologyOf(element),
        };
    }

    /// <summary>
    /// Control type, AutomationId, Name, ClassName and HelpText, with a default choice that finds
    /// exactly this element in its window: the control type plus the first identifying property,
    /// more properties while that is not unique, then the index among the matches. Checked with
    /// the same XPath the IDE builds from the choice, so capture and run find the same element.
    /// </summary>
    private static List<InspectedProperty> BuildProperties(AutomationElement window, AutomationElement element, string automationId, string name, string className)
    {
        var helpText = element.Properties.HelpText.ValueOrDefault ?? string.Empty;
        var values = new List<(string Name, string Value)>
        {
            ("controltype", ControlTypeName(element)),
            ("automationid", automationId),
            ("name", name),
            ("classname", className),
            ("helptext", helpText),
        };
        var use = new HashSet<string> { "controltype" };
        // Values that change between runs (generated ids, counters, times) come last.
        var identifying = new[] { "automationid", "name", "classname" }
            .Where(property => values.First(value => value.Name == property).Value.Length > 0)
            .OrderBy(property => LooksGenerated(values.First(value => value.Name == property).Value))
            .ToList();
        if (identifying.Count > 0) use.Add(identifying[0]);

        AutomationElement[] Matches()
        {
            try
            {
                return window.FindAllByXPath(PropertiesXPath(values.Where(value => use.Contains(value.Name))));
            }
            catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or InvalidOperationException or System.Xml.XPath.XPathException)
            {
                return [];
            }
        }

        var matches = Matches();
        foreach (var extra in identifying.Skip(1))
        {
            // A changing value would make the locator fail next time; the index narrows down instead.
            if (LooksGenerated(values.First(value => value.Name == extra).Value)) continue;
            if (matches.Length == 1 && matches[0].Equals(element)) break;
            use.Add(extra);
            var narrowed = Matches();
            // A property that loses the element (e.g. a changing name) stays unchecked.
            if (narrowed.Any(match => match.Equals(element))) matches = narrowed;
            else use.Remove(extra);
        }

        var position = Array.FindIndex(matches, match => match.Equals(element)) + 1;
        var needsIndex = !(matches.Length == 1 && position == 1) && position > 0;
        var properties = values
            .Where(value => value.Value.Length > 0)
            .Select(value => new InspectedProperty(value.Name, value.Value, use.Contains(value.Name)))
            .ToList();
        properties.Add(new InspectedProperty("index", Math.Max(1, position).ToString(System.Globalization.CultureInfo.InvariantCulture), needsIndex));
        return properties;
    }

    /// <summary>
    /// A value that will not be the same next time: GUIDs, hex blobs, framework counters, long
    /// digit runs (as stableValue in @botream/shared) and times of day.
    /// </summary>
    internal static bool LooksGenerated(string value)
    {
        var trimmed = value.Trim();
        return System.Text.RegularExpressions.Regex.IsMatch(trimmed, @"^[0-9a-fA-F]{12,}$|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-|\d{5,}|\b\d{1,2}:\d{2}(:\d{2})?\b");
    }

    /// <summary>Same XPath as desktopPropertiesToLocator in @botream/shared, for exact values.</summary>
    internal static string PropertiesXPath(IEnumerable<(string Name, string Value)> used)
    {
        var list = used.ToList();
        var type = list.FirstOrDefault(value => value.Name == "controltype").Value;
        var conditions = list
            .Where(value => value.Name is "automationid" or "name" or "classname" or "helptext")
            .Select(value => $"@{XPathAttribute(value.Name)}={XPathLiteral(value.Value)}")
            .ToList();
        var step = string.IsNullOrEmpty(type) || !type.All(char.IsLetter) ? "*" : type;
        return conditions.Count > 0 ? $"//{step}[{string.Join(" and ", conditions)}]" : $"//{step}";
    }

    private static string XPathAttribute(string property) => property switch
    {
        "automationid" => "AutomationId",
        "name" => "Name",
        "classname" => "ClassName",
        _ => "HelpText",
    };

    /// <summary>An XPath 1.0 string literal for any text (concat() when it has both kinds of quotes).</summary>
    internal static string XPathLiteral(string value)
    {
        if (!value.Contains('"')) return $"\"{value}\"";
        if (!value.Contains('\'')) return $"'{value}'";
        return "concat(" + string.Join(", '\"', ", value.Split('"').Select(part => $"\"{part}\"")) + ")";
    }

    /// <summary>
    /// The top-level window at a physical screen point with its bounds; null over the desktop
    /// background, the taskbar, or nothing readable.
    /// </summary>
    public (InspectedWindow Window, Rectangle Bounds)? WindowAt(int x, int y)
    {
        var element = ElementAt(x, y);
        if (element is null) return null;
        return Uia2Proxies.For<(InspectedWindow Window, Rectangle Bounds)?>(element, () =>
        {
            try
            {
                var window = TopLevelWindow(element);
                if (window.Equals(window.Automation.GetDesktop())) return null;
                if (window.Properties.ClassName.ValueOrDefault is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd") return null;
                return (DescribeWindow(window), window.BoundingRectangle);
            }
            catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or InvalidOperationException)
            {
                return null; // the window closed meanwhile
            }
        });
    }

    /// <summary>The top-level window a window handle belongs to (e.g. the one in front), or null when it cannot be read.</summary>
    public InspectedWindow? WindowOf(nint handle)
    {
        if (handle == 0) return null;
        try
        {
            return DescribeWindow(TopLevelWindow(_automation.FromHandle(handle)));
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or TimeoutException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }

    /// <summary>True when the element with the keyboard focus is a password field (its keys are not recorded).</summary>
    public bool FocusIsPassword()
    {
        try
        {
            return _automation.FocusedElement()?.Properties.IsPassword.ValueOrDefault == true;
        }
        catch (Exception exception) when (exception is System.Runtime.InteropServices.COMException or TimeoutException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    /// <summary>Name of the process that shows the element (e.g. notepad), or empty when it cannot be read.</summary>
    public static string ProcessNameOf(AutomationElement element)
    {
        try
        {
            using var process = Process.GetProcessById(element.Properties.ProcessId.ValueOrDefault);
            return process.ProcessName;
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            return string.Empty;
        }
    }

    /// <summary>The XPath from the element's window (what Inspect falls back to).</summary>
    public string XPathTo(AutomationElement element) => Uia2Proxies.For(element, () => BuildXPath(TopLevelWindow(element), element));

    public void Dispose()
    {
        _automation.Dispose();
        _uia2?.Dispose();
    }

    private static bool IsUnique(AutomationElement window, AutomationElement element, Func<FlaUI.Core.Conditions.ConditionFactory, FlaUI.Core.Conditions.ConditionBase> condition)
    {
        var matches = window.FindAllDescendants(condition);
        return matches.Length == 1 && matches[0].Equals(element);
    }

    /// <summary>The ancestor directly below the desktop: the window the element lives in.</summary>
    private static AutomationElement TopLevelWindow(AutomationElement element)
    {
        // In the element's own tree (UIA3 or UIA2).
        var walker = element.Automation.TreeWalkerFactory.GetControlViewWalker();
        var desktop = element.Automation.GetDesktop();
        var current = element;
        while (walker.GetParent(current) is { } parent && !parent.Equals(desktop)) current = parent;
        return current;
    }

    /// <summary>
    /// A path from the window, one step per level. Each step names the control type and is made
    /// unique among its siblings by AutomationId, then Name, then position, e.g.
    /// <c>/Pane[@AutomationId='NumberPad']/Button[@Name='Seven']</c>.
    /// </summary>
    private static string BuildXPath(AutomationElement window, AutomationElement element)
    {
        var walker = element.Automation.TreeWalkerFactory.GetControlViewWalker();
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
