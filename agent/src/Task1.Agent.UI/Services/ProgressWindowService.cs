using System.Windows;
using Task1.Agent.Hosting;
using Task1.Agent.UI.ViewModels;
using Task1.Agent.UI.Views;

namespace Task1.Agent.UI.Services;

/// <summary>Shows the floating progress window whenever an execution starts (once per execution).</summary>
public sealed class ProgressWindowService(ExecutionHost host) : IDisposable
{
    private string? _shownFor;

    public void Start() => host.Changed += OnChanged;

    public void Dispose() => host.Changed -= OnChanged;

    private void OnChanged()
    {
        Application.Current?.Dispatcher.BeginInvoke(() =>
        {
            // Hiding the window closes it; it does not come back for the same execution.
            if (host.Current is not { } running || running.ExecutionId == _shownFor) return;
            _shownFor = running.ExecutionId;
            new ExecutionProgressWindow(new ExecutionProgressViewModel(host, running.ExecutionId)).Show();
        });
    }
}
