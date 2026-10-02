using Task1.Agent.Core.Input;

namespace Task1.Agent.Core.Interfaces;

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

/// <summary>An element inside a window, located by UI Automation property, XPath or index.</summary>
public sealed record ElementQuery(WindowQuery Window, ElementLocator By, string Target);

public sealed record WindowInfo(string Title, string? Path, int ProcessId, int X, int Y, int Width, int Height, bool IsMinimized, bool IsMaximized, long Handle = 0);

public sealed record ElementInfo(string Name, string AutomationId, string ClassName, string ControlType);

/// <summary>A rectangle in pixels: relative to a window's top-left corner, or to the screen when no window is given.</summary>
public sealed record ScreenArea(int X, int Y, int Width, int Height);

/// <summary>
/// Marks a part of the screen while a command works on it (the area a <c>wait --type:screenchange</c>
/// watches), so the person at the machine sees what the task is looking at. Hosts with a desktop
/// (the tray app) provide it; disposing the mark removes it.
/// </summary>
public interface IScreenHighlighter
{
    /// <summary>Draws a frame around the area (screen pixels); the frame lies outside it, so the pixels inside stay as they are.</summary>
    IDisposable Show(ScreenArea screenArea);
}

/// <summary>The pixels of a screen area at one moment (ARGB, row by row), for detecting screen changes.</summary>
public sealed class ScreenSnapshot(int width, int height, int[] pixels)
{
    private readonly int[] _pixels = pixels;

    public int Width { get; } = width;

    public int Height { get; } = height;

    /// <summary>
    /// Percentage (0–100) of pixels that differ from <paramref name="other"/>; 100 when the size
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
