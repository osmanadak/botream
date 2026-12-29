using System.Windows;
using Botream.Agent.UI.Services;
using Botream.Agent.UI.ViewModels;
using Wpf.Ui.Controls;

namespace Botream.Agent.UI.Views;

public partial class SettingsWindow : FluentWindow
{
    private readonly SettingsViewModel _viewModel;

    public SettingsWindow(SettingsViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        DataContext = viewModel;
        Icon = StatusIcons.WindowIcon;
        viewModel.CloseRequested += Close;
    }

    private async void OnSave(object sender, RoutedEventArgs e)
    {
        // The token goes straight from the PasswordBox to the view model, never through bindings.
        _viewModel.NewToken = TokenBox.Password;
        await _viewModel.SaveCommand.ExecuteAsync(null);
    }

    private void OnCancel(object sender, RoutedEventArgs e) => Close();
}
