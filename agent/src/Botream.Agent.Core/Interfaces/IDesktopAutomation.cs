using Botream.Agent.Core.Input;

namespace Botream.Agent.Core.Interfaces;

public enum ElementLocator
{
    AutomationId,
    Name,
    ClassName,
    XPath,
    Index,
}

public enum WindowAction
{
    Activate,
    Close,
    Maximize,
    Minimize,
    Restore,
}

public enum ElementAction
{
    Click,
    DoubleClick,
    RightClick,
    Type,
    Clear,
    Select,
    Check,
    Uncheck,
    Hover,
    Focus,
    ExpandCollapse,
    ScrollTo,
    WaitFor,
}

public enum MouseAction
{
    Move,
    Click,
    DoubleClick,
    RightClick,
    MiddleClick,
    Drag,
    Scroll,
}

/// <summary>
/// What the mouse does. Positions are pixels from the window's top-left corner, or from the
/// screen's when no window is given; without a position clicks and scrolling happen where the
/// pointer is. <see cref="Amount"/> is wheel notches for Scroll (positive up, negative down).
/// </summary>
public sealed record MouseRequest(MouseAction Action, int? X = null, int? Y = null, int? ToX = null, int? ToY = null, double Amount = 0);

/// <summary>
/// The UI Automation technology desktop elements are found with (<c>--technology</c>). Windows
/// are always found with UIA3; the choice applies to the elements inside them.
/// </summary>
public enum DesktopTechnology
{
    /// <summary>UIA3 first; when it finds nothing, UIA2 with the same query.</summary>
    Auto,

    /// <summary>UI Automation 3 (the COM API): modern apps, WPF, UWP, most Win32.</summary>
    Uia3,

    /// <summary>UI Automation 2 (managed System.Windows.Automation): better for some older Win32/WinForms apps.</summary>
    Uia2,
}

/// <summary>The text forms of <see cref="DesktopTechnology"/> (<c>auto</c>, <c>uia3</c>, <c>uia2</c>).</summary>
public static class DesktopTechnologies
{
    /// <summary>
    /// The technology a text names, case-insensitively; null or empty is <see cref="DesktopTechnology.Auto"/>.
    /// False for any other text.
    /// </summary>
    public static bool TryParse(string? text, out DesktopTechnology technology)
    {
        technology = DesktopTechnology.Auto;
        switch (text?.Trim().ToLowerInvariant())
        {
            case null or "" or "auto":
                return true;
            case "uia3":
                technology = DesktopTechnology.Uia3;
                return true;
            case "uia2":
                technology = DesktopTechnology.Uia2;
                return true;
            default:
                return false;
        }
    }

    /// <summary>The text form: <c>auto</c>, <c>uia3</c> or <c>uia2</c>.</summary>
    public static string ToText(DesktopTechnology technology) => technology switch
    {
        DesktopTechnology.Uia3 => "uia3",
        DesktopTechnology.Uia2 => "uia2",
        _ => "auto",
    };
}

/// <summary>
/// An element inside a window, located by UI Automation property, XPath or index, with the
/// <see cref="DesktopTechnology"/> it is searched with.
/// </summary>
public sealed record ElementQuery(WindowQuery Window, ElementLocator By, string Target)
{
    /// <summary>Which UI Automation tree the element is searched in (<c>--technology</c>); Auto by default.</summary>
    public DesktopTechnology Technology { get; init; } = DesktopTechnology.Auto;
}

/// <summary>Where the wanted element lies, seen from its anchor (<c>--anchorposition</c>).</summary>
public enum AnchorPosition
{
    /// <summary>The closest match in any direction.</summary>
    Near,
    Right,
    Left,
    Below,
    Above,
}

/// <summary>
/// Picks, among several elements, the one closest to an anchor in a direction: the element's
/// rectangle must lie on that side of the anchor's (overlapping it on the other axis is best).
/// Shared by web and desktop automation; coordinates are in any common unit.
/// </summary>
public static class AnchorMath
{
    /// <summary>Index of the best candidate, or -1 when none lies on the wanted side.</summary>
    public static int Pick(AnchorPosition position, (double X, double Y, double Width, double Height) anchor, IReadOnlyList<(double X, double Y, double Width, double Height)?> candidates)
    {
        var best = -1;
        var bestScore = double.MaxValue;
        var (ax, ay, aw, ah) = anchor;
        var acx = ax + aw / 2;
        var acy = ay + ah / 2;
        for (var i = 0; i < candidates.Count; i++)
        {
            if (candidates[i] is not { } box) continue;
            var (x, y, w, h) = box;
            var cx = x + w / 2;
            var cy = y + h / 2;
            // Gap along the direction, plus how far the candidate sits off the anchor's line (weighted).
            double? score = position switch
            {
                AnchorPosition.Right => x + w / 2 >= ax + aw / 2 ? Math.Max(0, x - (ax + aw)) + Math.Abs(cy - acy) * 2 : null,
                AnchorPosition.Left => x + w / 2 <= ax + aw / 2 ? Math.Max(0, ax - (x + w)) + Math.Abs(cy - acy) * 2 : null,
                AnchorPosition.Below => y + h / 2 >= ay + ah / 2 ? Math.Max(0, y - (ay + ah)) + Math.Abs(cx - acx) * 2 : null,
                AnchorPosition.Above => y + h / 2 <= ay + ah / 2 ? Math.Max(0, ay - (y + h)) + Math.Abs(cx - acx) * 2 : null,
                _ => Math.Sqrt((cx - acx) * (cx - acx) + (cy - acy) * (cy - acy)),
            };
            if (score is { } value && value < bestScore)
            {
                bestScore = value;
                best = i;
            }
        }
        return best;
    }
}

public sealed record WindowInfo(string Title, string? Path, int ProcessId, int X, int Y, int Width, int Height, bool IsMinimized, bool IsMaximized, long Handle = 0);

public sealed record ElementInfo(string Name, string AutomationId, string ClassName, string ControlType);

/// <summary>A rectangle in pixels: relative to a window's top-left corner, or to the screen when no window is given.</summary>
public sealed record ScreenArea(int X, int Y, int Width, int Height);

/// <summary>What a screen mark stands for, which decides its colour.</summary>
public enum HighlightStyle
{
    /// <summary>An area a command watches (<c>wait --type:screenchange</c>): red.</summary>
    Watch,

    /// <summary>The element or point an action works on right now: orange.</summary>
    Action,
}

/// <summary>
/// Marks a part of the screen while a command works on it (the area a <c>wait --type:screenchange</c>
/// watches, the element a click goes to), so the person at the machine sees what the task is doing.
/// Hosts with a desktop (the tray app) provide it; disposing the mark removes it.
/// </summary>
public interface IScreenHighlighter
{
    /// <summary>Draws a frame around the area (screen pixels); the frame lies outside it, so the pixels inside stay as they are.</summary>
    IDisposable Show(ScreenArea screenArea, HighlightStyle style = HighlightStyle.Watch);
}

/// <summary>The pixels of a screen area at one moment (ARGB, row by row), for detecting screen changes.</summary>
public sealed class ScreenSnapshot(int width, int height, int[] pixels)
{
    private readonly int[] _pixels = pixels;

    public int Width { get; } = width;

    public int Height { get; } = height;

    /// <summary>
    /// Percentage (0â€“100) of pixels that differ from <paramref name="other"/>; 100 when the size
    /// changed (e.g. the window was resized).
    /// </summary>
    public double DifferenceFrom(ScreenSnapshot other)
    {
        if (other.Width != Width || other.Height != Height) return 100;
        if (_pixels.Length == 0) return 0;
        var changed = 0;
        for (var i = 0; i < _pixels.Length; i++)
        {
            if (_pixels[i] != other._pixels[i]) changed++;
        }
        return changed * 100.0 / _pixels.Length;
    }

    /// <summary>The pixels as 32-bit BGRA (the order GDI and Windows imaging use), row by row.</summary>
    public int[] Pixels => _pixels;
}

/// <summary>A line of recognised text and where it is (pixels, relative to the picture read).</summary>
public sealed record OcrLine(string Text, int X, int Y, int Width, int Height);

/// <summary>What OCR read: the whole text (lines joined with newlines) and each line with its position.</summary>
public sealed record OcrReading(string Text, IReadOnlyList<OcrLine> Lines);

/// <summary>
/// Reads text from pictures (Windows' built-in OCR). Languages are the ones installed on the
/// machine (Settings â†’ Language); null picks the user's languages.
/// </summary>
public interface IOcrEngine
{
    /// <summary>Language tags that can be read on this machine, e.g. "en-US", "tr".</summary>
    IReadOnlyList<string> Languages { get; }

    Task<OcrReading> ReadAsync(ScreenSnapshot picture, string? language, CancellationToken cancellationToken);

    Task<OcrReading> ReadFileAsync(string path, string? language, CancellationToken cancellationToken);
}

/// <summary>
/// Pictures of documents for the <c>document</c> command: PDF pages rendered as pictures (for OCR and
/// for models that read images), OCR of such a picture, and a picture made small enough to send.
/// </summary>
public interface IDocumentImaging
{
    /// <summary>The number of pages of a PDF.</summary>
    Task<int> PageCountAsync(string path, string? password, CancellationToken cancellationToken);

    /// <summary>PDF pages (numbered from 1) as PNG pictures at <paramref name="dpi"/> dots per inch.</summary>
    Task<IReadOnlyList<byte[]>> RenderPagesAsync(string path, string? password, IReadOnlyList<int> pages, int dpi, CancellationToken cancellationToken);

    /// <summary>The text of a picture (PNG, JPEG, BMP, TIFF, GIF bytes).</summary>
    Task<OcrReading> ReadPictureAsync(byte[] picture, string? language, CancellationToken cancellationToken);

    /// <summary>A JPEG of the picture, at most <paramref name="maxSide"/> pixels wide or high and <paramref name="maxBytes"/> long.</summary>
    byte[] ToJpeg(byte[] picture, int maxSide, int maxBytes);
}

/// <summary>
/// Windows UI Automation for one task run. Window lookups wait up to the given timeout;
/// elements are searched inside the first matching window. Must run in the interactive user
/// session (not in a Session 0 service).
/// </summary>
public interface IDesktopAutomation : IWindowProbe, IDisposable
{
    Task<WindowInfo> WaitForWindowAsync(WindowQuery window, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Starts a program and waits for the window it opens. Launchers that hand over to another
    /// process (e.g. calc.exe on Windows 10) are followed: the first new window is taken, or the
    /// first new one matching <paramref name="title"/> when given.
    /// </summary>
    Task<WindowInfo> LaunchAsync(string path, string? arguments, string? title, TimeSpan timeout, CancellationToken cancellationToken);

    Task WindowActionAsync(WindowQuery window, WindowAction action, TimeSpan timeout, CancellationToken cancellationToken);

    Task ResizeWindowAsync(WindowQuery window, int width, int height, TimeSpan timeout, CancellationToken cancellationToken);

    Task MoveWindowAsync(WindowQuery window, int x, int y, TimeSpan timeout, CancellationToken cancellationToken);

    Task<IReadOnlyList<WindowInfo>> ListWindowsAsync(CancellationToken cancellationToken);

    /// <summary>Performs an action; <paramref name="value"/> is used by Type and Select.</summary>
    Task ElementActionAsync(ElementQuery element, ElementAction action, string? value, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary><c>value</c>, <c>name</c>/<c>text</c>, <c>automationid</c>, <c>classname</c>, <c>controltype</c>, <c>isenabled</c>, <c>isoffscreen</c>, <c>ischecked</c>, <c>helptext</c>.</summary>
    Task<string?> GetElementPropertyAsync(ElementQuery element, string property, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Only <c>value</c> can be set.</summary>
    Task SetElementPropertyAsync(ElementQuery element, string property, string value, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>True when the element exists right now (the window may be waited for up to the timeout).</summary>
    Task<bool> ElementExistsAsync(ElementQuery element, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Among the elements matching <paramref name="element"/>, the one closest to the anchor in the
    /// given direction, as a query that finds exactly it (an indexed XPath). Waits for the anchor
    /// and for at least one match up to the timeout; throws <see cref="TimeoutException"/> when
    /// either is missing, <see cref="InvalidOperationException"/> when no match lies on that side.
    /// </summary>
    Task<ElementQuery> ResolveNearAsync(ElementQuery element, ElementQuery anchor, AnchorPosition position, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// The elements of the window (waited for up to the timeout) that a lost element could have
    /// become, for self-healing: those of the control type when given, otherwise all. Each with
    /// its object properties (controltype, automationid, name, classname, helptext) and an
    /// indexed XPath that finds it. With <see cref="DesktopTechnology.Auto"/> the UIA3 tree's
    /// elements, or the UIA2 tree's when UIA3 gives none.
    /// </summary>
    Task<IReadOnlyList<ElementCandidate>> FindCandidatesAsync(WindowQuery window, string? controlType, DesktopTechnology technology, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// The object properties of the element right now (no waiting), as <see cref="FindCandidatesAsync"/>
    /// reads them; null when it or its window is not there. For measuring how much an element changed since it was captured.
    /// </summary>
    Task<IReadOnlyDictionary<string, string>?> ReadElementPropertiesAsync(ElementQuery element, CancellationToken cancellationToken);

    Task<IReadOnlyList<ElementInfo>> GetChildrenAsync(ElementQuery element, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Types keys into the window (brought to the front first when <paramref name="activate"/>).</summary>
    Task SendKeysAsync(WindowQuery window, IReadOnlyList<KeyToken> keys, TimeSpan interval, bool activate, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Moves, clicks, drags or scrolls the mouse; a given window is brought to the front first.</summary>
    Task MouseAsync(WindowQuery? window, MouseRequest request, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Where the pointer is: relative to the window's top-left corner, or on the screen without one.</summary>
    Task<(int X, int Y)> GetMousePositionAsync(WindowQuery? window, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Captures the window (waited for up to the timeout), or the whole screen when
    /// <paramref name="window"/> is null; <paramref name="area"/> narrows it to a part of that.
    /// </summary>
    Task<ScreenSnapshot> CaptureScreenAsync(WindowQuery? window, ScreenArea? area, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>Where on the screen (pixels) a window, the whole screen, or an area of either is right now.</summary>
    Task<ScreenArea> ResolveScreenAreaAsync(WindowQuery? window, ScreenArea? area, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>
    /// Saves a picture of the window (brought to the front first), of the whole screen when
    /// <paramref name="window"/> is null, or of an <paramref name="area"/> of either. The file
    /// extension picks the format: .png, .jpg or .bmp.
    /// </summary>
    Task SaveScreenshotAsync(WindowQuery? window, ScreenArea? area, string path, TimeSpan timeout, CancellationToken cancellationToken);
}

public interface IDesktopAutomationFactory
{
    IDesktopAutomation Create();
}
