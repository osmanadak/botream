using System.Windows;
using System.Windows.Interop;
using Botream.Agent.Core.Interop;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Views;

namespace Botream.Agent.UI.Services;

/// <summary>
/// The "Cancel the capture?" dialog shown after Esc during a capture. Enter (the primary button)
/// cancels; Esc or closing keeps capturing and gives the focus back to the window that had it.
/// </summary>
public sealed class CaptureCancelPrompt : ICaptureCancelConfirmation
{
    private const string CancelChoice = "cancel";
    private const string ContinueChoice = "continue";

    public Task<bool> ConfirmAsync(CancellationToken cancellationToken)
    {
        var dispatcher = Application.Current.Dispatcher;
        return dispatcher.InvokeAsync(() => AskAsync(cancellationToken)).Task.Unwrap();
    }

    /// <summary>Shows the dialog; call on the UI thread. Cancelling the token closes it (answer: false).</summary>
    public static Task<bool> AskAsync(CancellationToken cancellationToken)
    {
        if (cancellationToken.IsCancellationRequested) return Task.FromResult(false);
        var answer = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var previous = Foreground.Current();
        var window = new MessagePromptWindow(
            Loc.T("Cancel the capture?"),
            Loc.T("Nothing has been captured yet. Are you sure you want to cancel the capture?"),
            [(Loc.T("Cancel capture"), CancelChoice), (Loc.T("Keep capturing"), ContinueChoice)],
            ContinueChoice);
        var registration = cancellationToken.Register(() => window.Dispatcher.BeginInvoke(window.Close));
        window.Closed += (_, _) =>
        {
            registration.Dispose();
            // Back to where the user was picking (e.g. the browser, so its page sees the keys again).
            if (window.Choice == ContinueChoice && previous != 0) Foreground.Bring(previous);
            answer.TrySetResult(window.Choice == CancelChoice && !cancellationToken.IsCancellationRequested);
        };
        window.Show();
        // The agent is in the background while the user picks: Activate alone would only flash it in the taskbar.
        Foreground.Bring(new WindowInteropHelper(window).Handle);
        window.Activate();
        return answer.Task;
    }
}
