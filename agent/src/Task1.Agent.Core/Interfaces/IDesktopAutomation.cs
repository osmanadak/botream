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

/// <summary>An element inside a window, located by UI Automation property, XPath or index.</summary>
public sealed record ElementQuery(WindowQuery Window, ElementLocator By, string Target);

public sealed record WindowInfo(string Title, string? Path, int ProcessId, int X, int Y, int Width, int Height, bool IsMinimized, bool IsMaximized, long Handle = 0);

public sealed record ElementInfo(string Name, string AutomationId, string ClassName, string ControlType);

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
}

public interface IDesktopAutomationFactory
{
    IDesktopAutomation Create();
}
