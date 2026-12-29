using System.Runtime.InteropServices;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Hosting;

namespace Botream.Agent.UI.Services;

/// <summary>
/// Builds what a desktop pick returns (capturedDesktopElementSchema in @botream/shared) from an
/// inspected element, and adds its screenshot. Shared by the desktop picker and the browser UI
/// watcher of web captures, so both answer with the same shape.
/// </summary>
internal static class DesktopPickResults
{
    /// <summary>How long the screen gets to repaint once the highlight is gone, before the screenshot.</summary>
    private static readonly TimeSpan RepaintDelay = TimeSpan.FromMilliseconds(150);

    /// <summary>A dictionary, so the screenshot can be added once the highlight is off the screen.</summary>
    public static DesktopPickResult Captured(InspectedElement element) => new("captured", new Dictionary<string, object?>
    {
        ["by"] = element.By,
        ["target"] = element.Target,
        ["automationId"] = element.AutomationId,
        ["name"] = element.Name,
        ["className"] = element.ClassName,
        ["controlType"] = element.ControlType,
        ["window"] = new { title = element.Window.Title, path = element.Window.Path, processName = element.Window.ProcessName },
        ["candidates"] = element.Candidates.Select(candidate => new { by = candidate.By, target = candidate.Target, unique = candidate.Unique }).ToList(),
        ["properties"] = element.Properties.Select(property => new { name = property.Name, value = property.Value, use = property.Use }).ToList(),
        // The tree the element was read from ("uia3" or "uia2"), stored as the command's --technology.
        ["technology"] = element.Technology,
    }, null)
    {
        Bounds = (ToRect(element.WindowBounds), ToRect(element.Bounds)),
    };

    /// <summary>
    /// Waits for the screen to repaint (the highlight has just been removed), then adds the window
    /// with the element marked as <c>screenshot</c> to a captured result.
    /// </summary>
    public static async Task<DesktopPickResult> WithScreenshotAsync(DesktopPickResult result)
    {
        if (result.Element is not Dictionary<string, object?> element || result.Bounds is not { } bounds) return result;
        await Task.Delay(RepaintDelay).ConfigureAwait(false);
        AddScreenshot(element, bounds.Window, bounds.Element);
        return result;
    }

    private static void AddScreenshot(Dictionary<string, object?> element, ScreenRect window, ScreenRect picked)
    {
        try
        {
            var image = ElementScreenshot.Take(
                new System.Drawing.Rectangle(window.X, window.Y, window.Width, window.Height),
                new System.Drawing.Rectangle(picked.X, picked.Y, picked.Width, picked.Height));
            if (image is null) return;
            element["screenshot"] = new
            {
                image = image.DataUrl,
                width = image.Width,
                height = image.Height,
                highlight = new { x = image.Highlight.X, y = image.Highlight.Y, width = image.Highlight.Width, height = image.Highlight.Height },
            };
        }
        catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or ExternalException or ArgumentException)
        {
            // The capture works without its picture (e.g. a locked screen).
        }
    }

    private static ScreenRect ToRect(System.Drawing.Rectangle rectangle) => new(rectangle.X, rectangle.Y, rectangle.Width, rectangle.Height);
}
