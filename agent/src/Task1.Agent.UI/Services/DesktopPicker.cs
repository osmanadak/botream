using System.Runtime.InteropServices;
using System.Windows;
using Task1.Agent.Automation.Desktop;
using Task1.Agent.Hosting;
using Task1.Agent.UI.Views;

namespace Task1.Agent.UI.Services;

/// <summary>Shows the picker overlay on the UI thread and completes with what the user picked.</summary>
public sealed class DesktopPicker : IDesktopElementPicker
{
    public Task<DesktopPickResult> PickAsync(CancellationToken cancellationToken)
    {
        var outcome = new TaskCompletionSource<DesktopPickResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var dispatcher = Application.Current.Dispatcher;
        dispatcher.BeginInvoke(() =>
        {
            var overlay = new PickerOverlayWindow();
            var registration = cancellationToken.Register(() => dispatcher.BeginInvoke(() => overlay.Cancel("Cancelled in the editor")));
            overlay.Finished += result =>
            {
                registration.Dispose();
                if (result.Element is Dictionary<string, object?> element && result.Bounds is { } bounds)
                {
                    // The window with the element marked, taken once the highlight layer is gone.
                    _ = Task.Run(async () =>
                    {
                        await Task.Delay(150);
                        AddScreenshot(element, bounds.Window, bounds.Element);
                        outcome.TrySetResult(result);
                    });
                    return;
                }
                outcome.TrySetResult(result);
            };
            overlay.Start();
        });
        return outcome.Task;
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

    public Task<RegionPickResult> PickRegionAsync(CancellationToken cancellationToken, bool point = false)
    {
        var outcome = new TaskCompletionSource<RegionPickResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var dispatcher = Application.Current.Dispatcher;
        dispatcher.BeginInvoke(() =>
        {
            var overlay = new RegionPickerWindow(point);
            var registration = cancellationToken.Register(() => dispatcher.BeginInvoke(() => overlay.Cancel("Cancelled in the editor")));
            overlay.Finished += (area, message) =>
            {
                registration.Dispose();
                if (area is null)
                {
                    outcome.TrySetResult(RegionPickResult.Cancelled(message ?? "Cancelled"));
                    return;
                }
                // The window under the middle of the area (the layer is closed by now), read off the UI thread.
                _ = Task.Run(() =>
                {
                    PickedWindow? window = null;
                    try
                    {
                        using var inspector = new DesktopElementInspector();
                        if (inspector.WindowAt(area.X + area.Width / 2, area.Y + area.Height / 2) is { } hit)
                        {
                            var bounds = hit.Bounds;
                            window = new PickedWindow(hit.Window.Title, hit.Window.Path, hit.Window.ProcessName, new ScreenRect(bounds.X, bounds.Y, bounds.Width, bounds.Height));
                        }
                    }
                    catch (Exception)
                    {
                        // No window information: the area stays relative to the screen.
                    }
                    outcome.TrySetResult(new RegionPickResult("captured", area, window, null));
                });
            };
            overlay.Start();
        });
        return outcome.Task;
    }
}
