namespace Task1.Agent.Hosting;

/// <summary>
/// Outcome of a desktop pick. <see cref="Element"/> has the shape of capturedDesktopElementSchema
/// in @task1/shared (serialized as it is).
/// </summary>
public sealed record DesktopPickResult(string Status, object? Element, string? Message)
{
    public static DesktopPickResult Cancelled(string message) => new("cancelled", null, message);
}

/// <summary>
/// Lets the user point at an element on the desktop. Provided by hosts in the user's session (the
/// tray app); the Windows service has no desktop and registers none.
/// </summary>
public interface IDesktopElementPicker
{
    /// <summary>Shows the picker until the user clicks an element or presses Esc, or the token is cancelled.</summary>
    Task<DesktopPickResult> PickAsync(CancellationToken cancellationToken);
}
