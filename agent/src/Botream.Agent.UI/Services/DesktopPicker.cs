using System.Windows;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Views;

namespace Botream.Agent.UI.Services;

/// <summary>Shows the picker overlay on the UI thread and completes with what the user picked.</summary>
public sealed class DesktopPicker : IDesktopElementPicker
{
    public Task<DesktopPickResult> PickAsync(CancellationToken cancellationToken, DesktopTechnology technology = DesktopTechnology.Auto)
    {
        var outcome = new TaskCompletionSource<DesktopPickResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var dispatcher = Application.Current.Dispatcher;
        dispatcher.BeginInvoke(() =>
        {
            var overlay = new PickerOverlayWindow(technology);
            var registration = cancellationToken.Register(() => dispatcher.BeginInvoke(() => overlay.Cancel("Cancelled in the editor")));
            overlay.Finished += result =>
            {
                registration.Dispose();
                // The window with the element marked, taken once the highlight layer is gone.
                _ = Task.Run(async () => outcome.TrySetResult(await DesktopPickResults.WithScreenshotAsync(result)));
            };
            overlay.Start();
        });
        return outcome.Task;
    }

    public Task<DesktopPickResult> WatchBrowserUiAsync(IReadOnlyCollection<string> browserProcesses, CancellationToken cancellationToken) =>
        BrowserUiWatcher.WatchAsync(browserProcesses, Application.Current.Dispatcher, cancellationToken);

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
