using System.Windows;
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
                outcome.TrySetResult(result);
            };
            overlay.Start();
        });
        return outcome.Task;
    }
}
