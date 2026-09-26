using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Threading;
using Task1.Agent.UI.ViewModels;

namespace Task1.Agent.UI.Views;

/// <summary>
/// Small always-on-top panel in the bottom-right corner while a task runs. It never takes the
/// keyboard focus, so sendkeys and desktop automation keep working on the target window.
/// </summary>
public partial class ExecutionProgressWindow : Window
{
    private const int GwlExStyle = -20;
    private const int WsExNoActivate = 0x08000000;
    private const int WsExToolWindow = 0x00000080;
    private static readonly TimeSpan CloseDelayAfterFinish = TimeSpan.FromSeconds(5);

    private readonly ExecutionProgressViewModel _viewModel;

    public ExecutionProgressWindow(ExecutionProgressViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        DataContext = viewModel;
        viewModel.Finished += () => new DispatcherTimer(CloseDelayAfterFinish, DispatcherPriority.Normal, (sender, _) =>
        {
            ((DispatcherTimer)sender!).Stop();
            Close();
        }, Dispatcher).Start();
        Header.MouseLeftButtonDown += (_, e) =>
        {
            if (e.ButtonState == MouseButtonState.Pressed) DragMove();
        };
        SourceInitialized += (_, _) => MakeNonActivating();
        Loaded += (_, _) => PlaceInCorner();
        Closed += (_, _) => viewModel.Dispose();
    }

    private void PlaceInCorner()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Right - ActualWidth - 4;
        Top = area.Bottom - ActualHeight - 4;
    }

    /// <summary>No focus on click, no Alt+Tab entry.</summary>
    private void MakeNonActivating()
    {
        var handle = new WindowInteropHelper(this).Handle;
        SetWindowLong(handle, GwlExStyle, GetWindowLong(handle, GwlExStyle) | WsExNoActivate | WsExToolWindow);
    }

    private void OnHide(object sender, RoutedEventArgs e) => Close();

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hWnd, int index, int newLong);
}
