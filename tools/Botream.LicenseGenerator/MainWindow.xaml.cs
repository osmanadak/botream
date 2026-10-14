using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Windows;
using Botream.LicenseGenerator.Cli;
using Botream.LicenseGenerator.Licensing;
using Microsoft.Win32;

namespace Botream.LicenseGenerator;

/// <summary>The license form, and the first-start choice between creating and importing a key.</summary>
public partial class MainWindow : Window
{
    private readonly SigningKeyStore _store = new();
    private string? _lastLicensePath;

    /// <summary>Creates the window.</summary>
    public MainWindow()
    {
        InitializeComponent();
        ResetForm();
        RefreshKeyState();
    }

    private void RefreshKeyState()
    {
        var hasKey = _store.HasKey;
        NoKeyPanel.Visibility = hasKey ? Visibility.Collapsed : Visibility.Visible;
        FormPanel.Visibility = hasKey ? Visibility.Visible : Visibility.Collapsed;
        ShowPublicKeyItem.IsEnabled = hasKey;
        ExportBackupItem.IsEnabled = hasKey;
        KeyStatusText.Text = hasKey
            ? $"Signing key: {_store.Directory} (protected for {Environment.UserName} on this computer). Keep an exported backup in a safe place."
            : $"No signing key yet. It will be kept in {_store.Directory}.";
    }

    private void ResetForm()
    {
        ServerKeyBox.Text = "";
        CustomerBox.Text = "";
        ExpiryPicker.SelectedDate = DateTime.Today.AddYears(1);
        AdministratorsBox.Text = "1";
        BotCreatorsBox.Text = "1";
        RunnersBox.Text = "1";
        NotesBox.Text = "";
        ShowError(null);
        SummaryPanel.Visibility = Visibility.Collapsed;
    }

    private void ShowError(string? message)
    {
        ErrorText.Text = message ?? "";
        ErrorText.Visibility = message is null ? Visibility.Collapsed : Visibility.Visible;
    }

    // ─── Key ───────────────────────────────────────────────────────────

    private void CreateKey_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            _store.CreateKey();
            RefreshKeyState();
            var answer = MessageBox.Show(this,
                "The signing key was created.\n\nExport a password-protected backup now and keep it in a safe place: if this Windows profile is lost, no new licenses can be made for servers that trust this key.\n\nExport a backup now?",
                Title, MessageBoxButton.YesNo, MessageBoxImage.Information);
            if (answer == MessageBoxResult.Yes) ExportBackup();
            ShowPublicKey();
        }
        catch (Exception error) when (error is InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, error.Message, Title, MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void ShowPublicKey_Click(object sender, RoutedEventArgs e) => ShowPublicKey();

    private void ShowPublicKey()
    {
        try
        {
            new PublicKeyWindow(_store.PublicKeyPem()) { Owner = this }.ShowDialog();
        }
        catch (InvalidOperationException error)
        {
            MessageBox.Show(this, error.Message, Title, MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void ExportBackup_Click(object sender, RoutedEventArgs e) => ExportBackup();

    private void ExportBackup()
    {
        var prompt = new PasswordWindow("Export key backup", "Choose a password for the backup (at least 12 characters). Without it the backup cannot be imported.", confirm: true) { Owner = this };
        if (prompt.ShowDialog() != true) return;
        var dialog = new SaveFileDialog
        {
            Title = "Save the key backup",
            FileName = $"Botream-License-Signing-Key-{DateTime.Today:yyyy-MM-dd}.pem",
            Filter = "Key backup (*.pem)|*.pem",
        };
        if (dialog.ShowDialog(this) != true) return;
        try
        {
            File.WriteAllText(dialog.FileName, _store.ExportBackup(prompt.Password) + Environment.NewLine);
            MessageBox.Show(this, $"Key backup saved to {dialog.FileName}.\n\nKeep the file and its password in separate safe places (never in the source code repository).", Title, MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, error.Message, Title, MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void ImportBackup_Click(object sender, RoutedEventArgs e)
    {
        var replace = false;
        if (_store.HasKey)
        {
            var answer = MessageBox.Show(this,
                "This computer already has a signing key. Importing a backup replaces it: servers that trust the current key will not accept licenses signed with the imported one.\n\nReplace the current key?",
                Title, MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
            if (answer != MessageBoxResult.Yes) return;
            replace = true;
        }
        var dialog = new OpenFileDialog { Title = "Open a key backup", Filter = "Key backup (*.pem)|*.pem|All files (*.*)|*.*" };
        if (dialog.ShowDialog(this) != true) return;
        var prompt = new PasswordWindow("Import key backup", "Enter the password of the backup.", confirm: false) { Owner = this };
        if (prompt.ShowDialog() != true) return;
        try
        {
            _store.ImportBackup(File.ReadAllText(dialog.FileName), prompt.Password, replace);
            RefreshKeyState();
            MessageBox.Show(this, "The signing key was imported.", Title, MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception error) when (error is InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, error.Message, Title, MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void OpenKeyFolder_Click(object sender, RoutedEventArgs e)
    {
        Directory.CreateDirectory(_store.Directory);
        Process.Start(new ProcessStartInfo("explorer.exe", $"\"{_store.Directory}\"") { UseShellExecute = true });
    }

    private void About_Click(object sender, RoutedEventArgs e) =>
        MessageBox.Show(this,
            $"Botream License Generator {typeof(MainWindow).Assembly.GetName().Version?.ToString(3)}\n\nCreates license files (.lic) signed with ECDSA P-256 for Botream servers. Internal tool: do not give it to customers.",
            Title, MessageBoxButton.OK, MessageBoxImage.Information);

    // ─── License ───────────────────────────────────────────────────────

    private void PlusOneYear_Click(object sender, RoutedEventArgs e) => ExpiryPicker.SelectedDate = DateTime.Today.AddYears(1);

    private void PlusThreeYears_Click(object sender, RoutedEventArgs e) => ExpiryPicker.SelectedDate = DateTime.Today.AddYears(3);

    private void Clear_Click(object sender, RoutedEventArgs e) => ResetForm();

    private void CreateLicense_Click(object sender, RoutedEventArgs e)
    {
        ShowError(null);
        LicenseData license;
        try
        {
            if (ExpiryPicker.SelectedDate is not { } expiry) throw new ArgumentException("Choose the expiry date.");
            if (expiry.Date < DateTime.Today) throw new ArgumentException("The expiry date is in the past.");
            license = LicenseData.Create(
                ServerKeyBox.Text,
                CustomerBox.Text,
                DateOnly.FromDateTime(expiry),
                ParseCount(AdministratorsBox.Text, "Administrators"),
                ParseCount(BotCreatorsBox.Text, "Bot Creators"),
                ParseCount(RunnersBox.Text, "Runners"),
                NotesBox.Text);
        }
        catch (ArgumentException error)
        {
            ShowError(error.Message);
            return;
        }

        try
        {
            using var key = _store.LoadPrivateKey();
            var file = LicenseFile.Sign(license, key);
            var dialog = new SaveFileDialog
            {
                Title = "Save the license",
                FileName = file.SuggestedFileName(),
                Filter = "Botream license (*.lic)|*.lic",
                DefaultExt = ".lic",
            };
            if (dialog.ShowDialog(this) != true) return;
            file.Save(dialog.FileName);
            _lastLicensePath = dialog.FileName;
            SummaryText.Text = $"File:  {dialog.FileName}{Environment.NewLine}{CommandLine.Summary(license)}";
            SummaryPanel.Visibility = Visibility.Visible;
        }
        catch (Exception error) when (error is InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            ShowError(error.Message);
        }
    }

    private void OpenLicenseFolder_Click(object sender, RoutedEventArgs e)
    {
        if (_lastLicensePath is null) return;
        Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{_lastLicensePath}\"") { UseShellExecute = true });
    }

    private static int ParseCount(string text, string name)
    {
        if (!int.TryParse(text.Trim(), NumberStyles.None, CultureInfo.CurrentCulture, out var value) || value > LicenseData.MaxSeats)
        {
            throw new ArgumentException($"{name}: enter a whole number between 0 and {LicenseData.MaxSeats:N0}.");
        }
        return value;
    }
}
