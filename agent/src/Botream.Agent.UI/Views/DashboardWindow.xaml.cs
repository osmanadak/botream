using System.Collections.Specialized;
using Botream.Agent.UI.Services;
using Botream.Agent.UI.ViewModels;
using Wpf.Ui.Controls;

namespace Botream.Agent.UI.Views;

public partial class DashboardWindow : FluentWindow
{
    public DashboardWindow(DashboardViewModel viewModel)
    {
        InitializeComponent();
        DataContext = viewModel;
        Icon = StatusIcons.WindowIcon;
        TitleBar.Icon = new ImageIcon { Source = StatusIcons.WindowIcon, Width = 16, Height = 16 };

        // Follow the newest log line.
        viewModel.Logs.CollectionChanged += OnLogsChanged;
        Closed += (_, _) => viewModel.Logs.CollectionChanged -= OnLogsChanged;
        Loaded += (_, _) => ScrollLogsToEnd();
    }

    public void ShowLogs() => Tabs.SelectedItem = LogsTab;

    private void OnLogsChanged(object? sender, NotifyCollectionChangedEventArgs e)
    {
        if (e.Action == NotifyCollectionChangedAction.Add) ScrollLogsToEnd();
    }

    private void ScrollLogsToEnd()
    {
        if (LogList.Items.Count > 0) LogList.ScrollIntoView(LogList.Items[^1]);
    }
}
