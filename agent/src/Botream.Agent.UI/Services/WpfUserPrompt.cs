using System.Windows;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.UI.Views;

namespace Botream.Agent.UI.Services;

/// <summary>Shows <c>messagebox</c> dialogs from the execution thread on the UI thread.</summary>
public sealed class WpfUserPrompt : IUserPrompt
{
    public Task<string> ShowMessageAsync(string title, string message, MessageButtons buttons, TimeSpan? autoClose, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var answer = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var dispatcher = Application.Current.Dispatcher;
        dispatcher.BeginInvoke(() =>
        {
            var window = new MessagePromptWindow(title, message, buttons, autoClose);
            // Stopping the task closes the dialog instead of leaving it behind.
            var registration = cancellationToken.Register(() => dispatcher.BeginInvoke(() =>
            {
                answer.TrySetCanceled(cancellationToken);
                window.Close();
            }));
            window.Chosen += choice =>
            {
                registration.Dispose();
                answer.TrySetResult(choice);
            };
            window.Show();
            window.Activate();
        });
        return answer.Task;
    }

    public Task<string?> AskAsync(PromptRequest request, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var answer = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var dispatcher = Application.Current.Dispatcher;
        dispatcher.BeginInvoke(() =>
        {
            var window = new InputPromptWindow(request);
            var registration = cancellationToken.Register(() => dispatcher.BeginInvoke(() =>
            {
                answer.TrySetCanceled(cancellationToken);
                window.Close();
            }));
            window.Closed += (_, _) =>
            {
                registration.Dispose();
                answer.TrySetResult(window.Answer);
            };
            window.Show();
            window.Activate();
        });
        return answer.Task;
    }
}
