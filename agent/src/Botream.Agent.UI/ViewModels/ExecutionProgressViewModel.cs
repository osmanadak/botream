using System.Windows.Media;
using System.Windows.Threading;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Botream.Agent.Core.Models;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;

namespace Botream.Agent.UI.ViewModels;

/// <summary>
/// State of the floating progress window for one execution. Polls the host on a short timer
/// instead of reacting to every command, so tight loops cannot flood the UI thread.
/// </summary>
public sealed partial class ExecutionProgressViewModel : ObservableObject, IDisposable
{
    private static readonly Brush Running = Frozen(0x4F, 0x46, 0xE5);
    private static readonly Brush Paused = Frozen(0xD9, 0x77, 0x06);
    private static readonly Brush Success = Frozen(0x16, 0xA3, 0x4A);
    private static readonly Brush Failure = Frozen(0xDC, 0x26, 0x26);

    private readonly ExecutionHost _host;
    private readonly DispatcherTimer _timer;
    private readonly string _executionId;
    private DateTimeOffset _startedAt;

    public ExecutionProgressViewModel(ExecutionHost host, string executionId)
    {
        _host = host;
        _executionId = executionId;
        _startedAt = DateTimeOffset.Now;
        _timer = new DispatcherTimer(TimeSpan.FromMilliseconds(200), DispatcherPriority.Background, (_, _) => Refresh(), Dispatcher.CurrentDispatcher);
        Refresh();
        _timer.Start();
    }

    /// <summary>Raised once when the execution has finished (the window closes a little later).</summary>
    public event Action? Finished;

    [ObservableProperty]
    private string _taskName = string.Empty;

    [ObservableProperty]
    private string _command = Loc.T("Starting…");

    [ObservableProperty]
    private string _lineText = string.Empty;

    [ObservableProperty]
    private double _percent;

    [ObservableProperty]
    private string _elapsed = Format(TimeSpan.Zero);

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(PauseLabel))]
    private bool _isPaused;

    /// <summary>Why the run waits (the pausetask message); empty when none.</summary>
    [ObservableProperty]
    private string _pauseMessage = string.Empty;

    [ObservableProperty]
    private bool _isFinished;

    [ObservableProperty]
    private string _statusText = Loc.T("Running");

    [ObservableProperty]
    private Brush _statusBrush = Running;

    /// <summary>"Run" continues a paused run.</summary>
    public string PauseLabel => IsPaused ? Loc.T("Run") : Loc.T("Pause");

    [RelayCommand]
    private void TogglePause()
    {
        if (IsPaused) _host.Resume();
        else _host.Pause();
        Refresh();
    }

    [RelayCommand]
    private void Stop() => _host.Cancel(_executionId);

    public void Dispose() => _timer.Stop();

    private void Refresh()
    {
        if (_host.Progress is { } progress && progress.ExecutionId == _executionId)
        {
            _startedAt = progress.StartedAt;
            TaskName = progress.TaskName;
            Command = progress.Command;
            LineText = progress.Line > 0 ? Loc.T("Line {line} of {total}", ("line", progress.Line), ("total", progress.TotalLines))
                : Loc.T("{total} lines", ("total", progress.TotalLines));
            Percent = Math.Clamp(100.0 * progress.Line / progress.TotalLines, 0, 100);
            IsPaused = progress.IsPaused;
            PauseMessage = progress.IsPaused ? progress.PauseMessage ?? string.Empty : string.Empty;
            StatusText = IsPaused ? Loc.T("Paused") : Loc.T("Running");
            StatusBrush = IsPaused ? Paused : Running;
            Elapsed = Format(DateTimeOffset.Now - _startedAt);
            return;
        }

        var finished = _host.Recent.FirstOrDefault(run => run.ExecutionId == _executionId);
        if (finished is null || IsFinished) return;
        _timer.Stop();
        IsFinished = true;
        IsPaused = false;
        PauseMessage = string.Empty;
        TaskName = finished.TaskName;
        Elapsed = Format(finished.Duration);
        (StatusText, StatusBrush) = finished.Status switch
        {
            ExecutionStatus.Completed => (Loc.T("Completed"), Success),
            ExecutionStatus.Cancelled => (Loc.T("Stopped"), Paused),
            _ => (Loc.T("Failed"), Failure),
        };
        if (finished.Status == ExecutionStatus.Completed) Percent = 100;
        Command = finished.Error ?? (finished.Status == ExecutionStatus.Completed ? Loc.T("All commands finished") : Loc.T("The task was stopped"));
        Finished?.Invoke();
    }

    private static string Format(TimeSpan duration) =>
        duration.TotalSeconds < 60
            ? Loc.T("{seconds} s", ("seconds", duration.TotalSeconds.ToString("0.0", Loc.Culture)))
            : Loc.T("{minutes}:{seconds} min", ("minutes", (int)duration.TotalMinutes), ("seconds", duration.Seconds.ToString("00", Loc.Culture)));

    private static SolidColorBrush Frozen(byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }
}
