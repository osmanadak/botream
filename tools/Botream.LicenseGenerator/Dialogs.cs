using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;

namespace Botream.LicenseGenerator;

/// <summary>Asks for a password (twice when <c>confirm</c> is set).</summary>
public sealed class PasswordWindow : Window
{
    private readonly PasswordBox _password = new() { Padding = new Thickness(6, 4, 6, 4) };
    private readonly PasswordBox _repeat = new() { Padding = new Thickness(6, 4, 6, 4) };
    private readonly TextBlock _error = new() { Foreground = Brushes.Firebrick, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 8, 0, 0), Visibility = Visibility.Collapsed };
    private readonly bool _confirm;

    /// <summary>Creates the dialog.</summary>
    public PasswordWindow(string title, string message, bool confirm)
    {
        _confirm = confirm;
        Title = title;
        Width = 420;
        SizeToContent = SizeToContent.Height;
        ResizeMode = ResizeMode.NoResize;
        WindowStartupLocation = WindowStartupLocation.CenterOwner;
        FontFamily = new FontFamily("Segoe UI");
        FontSize = 13;

        var panel = new StackPanel { Margin = new Thickness(18) };
        panel.Children.Add(new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 10) });
        panel.Children.Add(new TextBlock { Text = "Password", FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 4) });
        panel.Children.Add(_password);
        if (confirm)
        {
            panel.Children.Add(new TextBlock { Text = "Repeat the password", FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 10, 0, 4) });
            panel.Children.Add(_repeat);
        }
        panel.Children.Add(_error);
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 16, 0, 0) };
        var ok = new Button { Content = "OK", IsDefault = true, MinWidth = 80, Padding = new Thickness(12, 5, 12, 5) };
        ok.Click += (_, _) => Accept();
        var cancel = new Button { Content = "Cancel", IsCancel = true, MinWidth = 80, Padding = new Thickness(12, 5, 12, 5), Margin = new Thickness(8, 0, 0, 0) };
        buttons.Children.Add(ok);
        buttons.Children.Add(cancel);
        panel.Children.Add(buttons);
        Content = panel;
        Loaded += (_, _) => _password.Focus();
    }

    /// <summary>The password entered.</summary>
    public string Password => _password.Password;

    private void Accept()
    {
        string? problem = null;
        if (_password.Password.Length == 0) problem = "Enter the password.";
        else if (_confirm && _password.Password.Length < 12) problem = "Use at least 12 characters.";
        else if (_confirm && _password.Password != _repeat.Password) problem = "The passwords do not match.";
        if (problem is not null)
        {
            _error.Text = problem;
            _error.Visibility = Visibility.Visible;
            return;
        }
        DialogResult = true;
    }
}

/// <summary>Shows the public key (PEM) with Copy and Save.</summary>
public sealed class PublicKeyWindow : Window
{
    /// <summary>Creates the window.</summary>
    public PublicKeyWindow(string pem)
    {
        Title = "Public key";
        Width = 560;
        SizeToContent = SizeToContent.Height;
        WindowStartupLocation = WindowStartupLocation.CenterOwner;
        FontFamily = new FontFamily("Segoe UI");
        FontSize = 13;

        var panel = new StackPanel { Margin = new Thickness(18) };
        panel.Children.Add(new TextBlock
        {
            Text = "Botream servers verify licenses with this public key. It is not secret: it is built into the server (server/src/licensing/license-public-key.ts).",
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 10),
        });
        panel.Children.Add(new TextBox { Text = pem, IsReadOnly = true, FontFamily = new FontFamily("Consolas"), FontSize = 12, TextWrapping = TextWrapping.Wrap, Padding = new Thickness(6) });
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 14, 0, 0) };
        var copy = new Button { Content = "Copy", MinWidth = 80, Padding = new Thickness(12, 5, 12, 5) };
        copy.Click += (_, _) =>
        {
            Clipboard.SetText(pem);
            copy.Content = "Copied";
        };
        var save = new Button { Content = "Save as…", MinWidth = 80, Padding = new Thickness(12, 5, 12, 5), Margin = new Thickness(8, 0, 0, 0) };
        save.Click += (_, _) =>
        {
            var dialog = new SaveFileDialog { Title = "Save the public key", FileName = "botream-license-public-key.pem", Filter = "PEM (*.pem)|*.pem" };
            if (dialog.ShowDialog(this) == true) File.WriteAllText(dialog.FileName, pem + Environment.NewLine);
        };
        var close = new Button { Content = "Close", IsCancel = true, MinWidth = 80, Padding = new Thickness(12, 5, 12, 5), Margin = new Thickness(8, 0, 0, 0) };
        buttons.Children.Add(copy);
        buttons.Children.Add(save);
        buttons.Children.Add(close);
        panel.Children.Add(buttons);
        Content = panel;
    }
}
