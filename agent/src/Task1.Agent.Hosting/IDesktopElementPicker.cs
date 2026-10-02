namespace Task1.Agent.Hosting;

/// <summary>
/// Outcome of a desktop pick. <see cref="Element"/> has the shape of capturedDesktopElementSchema
/// in @task1/shared (serialized as it is).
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
/// Lets the user point at an element on the desktop, or mark an area of the screen. Provided by
/// hosts in the user's session (the tray app); the Windows service has no desktop and registers none.
/// </summary>
public interface IDesktopElementPicker
{
    /// <summary>Shows the picker until the user clicks an element or presses Esc, or the token is cancelled.</summary>
    Task<DesktopPickResult> PickAsync(CancellationToken cancellationToken);

    /// <summary>
    /// Lets the user drag a rectangle on the screen (wait for a screen change), or with
    /// <paramref name="point"/> click one point (a 1 × 1 area, for mouse positions); Esc or a right-click cancels.
    /// </summary>
    Task<RegionPickResult> PickRegionAsync(CancellationToken cancellationToken, bool point = false);
}
