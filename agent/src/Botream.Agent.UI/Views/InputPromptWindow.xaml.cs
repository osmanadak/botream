using System.Globalization;
using System.Windows;
using System.Windows.Input;
using Microsoft.Win32;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Services;

namespace Botream.Agent.UI.Views;

/// <summary>
/// The <c>prompt</c> dialog: always on top, asks for text, a password, a number, one of a list of
/// choices, or a file or folder (typed or picked with Browse). Enter confirms; Esc, Cancel or
/// closing the window leaves <see cref="Answer"/> null.
/// </summary>
public partial class InputPromptWindow : Window
{
    private readonly PromptRequest _request;

    public InputPromptWindow(PromptRequest request)
    {
        InitializeComponent();
        _request = request;
        Title = request.Title;
        TitleText.Text = request.Title;
        MessageText.Text = request.Message;
        Icon = StatusIcons.WindowIcon;

        switch (request.Kind)
        {
            case PromptKind.Password:
                PasswordInput.Visibility = Visibility.Visible;
                PasswordInput.Password = request.Default ?? string.Empty;
                break;
            case PromptKind.Choice:
                ChoiceInput.Visibility = Visibility.Visible;
                ChoiceInput.ItemsSource = request.Options;
                // A default that is not one of the choices is ignored; the first choice is selected.
                ChoiceInput.SelectedItem = request.Options.FirstOrDefault(option => option.Equals(request.Default, StringComparison.OrdinalIgnoreCase)) ?? request.Options.FirstOrDefault();
                break;
            default:
                ValueInput.Visibility = Visibility.Visible;
                ValueInput.Text = request.Default ?? string.Empty;
                ValueInput.SelectAll();
                BrowseButton.Visibility = request.Kind is PromptKind.File or PromptKind.Folder ? Visibility.Visible : Visibility.Collapsed;
                break;
        }

        BrowseButton.Click += (_, _) => Browse();
        OkButton.Click += (_, _) => Confirm();
        CancelButton.Click += (_, _) => Close();
        Header.MouseLeftButtonDown += (_, e) =>
        {
            if (e.ButtonState == MouseButtonState.Pressed) DragMove();
        };
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key != Key.Escape) return;
            e.Handled = true;
            Close();
        };
        Loaded += (_, _) =>
        {
            UIElement input = request.Kind switch
            {
                PromptKind.Password => PasswordInput,
                PromptKind.Choice => ChoiceInput,
                _ => ValueInput,
            };
            input.Focus();
        };
    }

    /// <summary>The confirmed value; null when the dialog was cancelled or closed.</summary>
    public string? Answer { get; private set; }

    private void Confirm()
    {
        var value = _request.Kind switch
        {
            PromptKind.Password => PasswordInput.Password,
            PromptKind.Choice => ChoiceInput.SelectedItem as string ?? string.Empty,
            _ => ValueInput.Text.Trim(),
        };
        if (_request.Kind == PromptKind.Number)
        {
            // Typed the way this Windows user writes numbers (12,5 or 12.5); handed on as 12.5.
            if (!decimal.TryParse(value, NumberStyles.Number, CultureInfo.CurrentCulture, out var number)
                && !decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out number))
            {
                ShowError(Loc.T("Enter a number."));
                return;
            }
            value = number.ToString(CultureInfo.InvariantCulture);
        }
        if (_request.Kind is PromptKind.File or PromptKind.Folder && value.Length == 0)
        {
            ShowError(_request.Kind == PromptKind.File ? Loc.T("Choose a file.") : Loc.T("Choose a folder."));
            return;
        }
        Answer = value;
        Close();
    }

    private void ShowError(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }

    private void Browse()
    {
        if (_request.Kind == PromptKind.Folder)
        {
            var dialog = new OpenFolderDialog { Title = _request.Title };
            if (dialog.ShowDialog(this) == true) ValueInput.Text = dialog.FolderName;
        }
        else
        {
            var dialog = new OpenFileDialog { Title = _request.Title, CheckFileExists = false };
            if (dialog.ShowDialog(this) == true) ValueInput.Text = dialog.FileName;
        }
    }
}
