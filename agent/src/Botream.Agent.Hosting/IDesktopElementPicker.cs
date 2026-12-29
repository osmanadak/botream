namespace Botream.Agent.Hosting;

/// <summary>
/// Outcome of a desktop pick. <see cref="Element"/> has the shape of capturedDesktopElementSchema
/// in @botream/shared (serialized as it is).
/// </summary>
public sealed record DesktopPickResult(string Status, object? Element, string? Message)
{
    /// <summary>Where the picked element and its window are on the screen (physical pixels), for the screenshot.</summary>
    public (ScreenRect Window, ScreenRect Element)? Bounds { get; init; }

    public static DesktopPickResult Cancelled(string message) => new("cancelled", null, message);
}

/// <summary>A rectangle in physical screen pixels.</summary>
public sealed record ScreenRect(int X, int Y, int Width, int Height);

/// <summary>The top-level window under a picked area.</summary>
public sealed record PickedWindow(string Title, string? Path, string ProcessName, ScreenRect Bounds);

/// <summary>Outcome of a screen area pick: the area (screen pixels) and the window under its middle, if any.</summary>
public sealed record RegionPickResult(string Status, ScreenRect? Area, PickedWindow? Window, string? Message)
{
    public static RegionPickResult Cancelled(string message) => new("cancelled", null, null, message);
}

/// <summary>What the Windows dialog asks for: an existing file, a file to save (new name allowed) or a folder.</summary>
public sealed record PathPickRequest(bool Folder, bool NewFile, string? InitialPath);

/// <summary>
/// Shows the Windows Open / Save / folder dialog for the editor's Browse button. Provided by hosts
/// in the user's session (the tray app); the Windows service has no desktop and registers none.
/// </summary>
public interface IPathPicker
{
    /// <summary>The chosen path, or null when the user cancelled the dialog.</summary>
    Task<string?> PickAsync(PathPickRequest request, CancellationToken cancellationToken);
}

/// <summary>
/// Asks "Cancel the capture?" after Esc during a capture. Provided by hosts in the user's session
/// (the tray app); without one Esc cancels right away.
/// </summary>
public interface ICaptureCancelConfirmation
{
    /// <summary>
    /// True when the user confirms; false when they keep capturing, or when
    /// <paramref name="cancellationToken"/> is cancelled (the capture ended meanwhile), which closes the dialog.
    /// </summary>
    Task<bool> ConfirmAsync(CancellationToken cancellationToken);
}

/// <summary>
/// Lets the user point at an element on the desktop, or mark an area of the screen. Provided by
/// hosts in the user's session (the tray app); the Windows service has no desktop and registers none.
/// </summary>
public interface IDesktopElementPicker
{
    /// <summary>
    /// Shows the picker until the user clicks an element or cancels (Esc, confirmed), or the token is cancelled.
    /// Elements are read with <paramref name="technology"/>; the result's <c>technology</c> names the tree used.
    /// </summary>
    Task<DesktopPickResult> PickAsync(CancellationToken cancellationToken, Botream.Agent.Core.Interfaces.DesktopTechnology technology = Botream.Agent.Core.Interfaces.DesktopTechnology.Auto);

    /// <summary>
    /// Lets the user drag a rectangle on the screen (wait for a screen change), or with
    /// <paramref name="point"/> click one point (a 1 × 1 area, for mouse positions); Esc or a right-click cancels.
    /// </summary>
    Task<RegionPickResult> PickRegionAsync(CancellationToken cancellationToken, bool point = false);

    /// <summary>
    /// Watches left clicks on the whole desktop while a web capture runs (<c>technology: auto</c>).
    /// A click on the own UI of a browser in <paramref name="browserProcesses"/> (its native dialogs,
    /// address bar, bubbles; see <see cref="BrowserUiRules.IsBrowserUi"/>) is swallowed and the element
    /// is read with UIA3; every other click (web pages, the tab strip, the title bar, other programs)
    /// passes through untouched. Completes with the captured element (the shape of a desktop pick,
    /// with its screenshot), or cancelled once <paramref name="cancellationToken"/> is cancelled,
    /// which also removes the mouse hook.
    /// </summary>
    Task<DesktopPickResult> WatchBrowserUiAsync(IReadOnlyCollection<string> browserProcesses, CancellationToken cancellationToken);
}
