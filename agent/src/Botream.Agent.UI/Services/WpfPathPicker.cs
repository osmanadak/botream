using System.IO;
using System.Windows;
using Microsoft.Win32;
using Botream.Agent.Hosting;
using Botream.Agent.UI.Localization;

namespace Botream.Agent.UI.Services;

/// <summary>
/// The Windows Open, Save and folder dialogs for the editor's Browse button. They are shown over
/// an invisible always-on-top window, so they open in front of the browser the user works in.
/// </summary>
public sealed class WpfPathPicker : IPathPicker
{
    public Task<string?> PickAsync(PathPickRequest request, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var answer = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        Application.Current.Dispatcher.BeginInvoke(() =>
        {
            var owner = new Window
            {
                Width = 0,
                Height = 0,
                WindowStyle = WindowStyle.None,
                AllowsTransparency = true,
                Opacity = 0,
                ShowInTaskbar = false,
                ShowActivated = true,
                Topmost = true,
                WindowStartupLocation = WindowStartupLocation.CenterScreen,
            };
            try
            {
                owner.Show();
                owner.Activate();
                answer.TrySetResult(Show(request, owner));
            }
            catch (Exception exception)
            {
                answer.TrySetException(exception);
            }
            finally
            {
                owner.Close();
            }
        });
        return answer.Task;
    }

    private static string? Show(PathPickRequest request, Window owner)
    {
        var (folder, name) = StartAt(request);
        if (request.Folder)
        {
            var dialog = new OpenFolderDialog { Title = Loc.T("Choose a folder") };
            if (folder is not null) dialog.InitialDirectory = folder;
            return dialog.ShowDialog(owner) == true ? dialog.FolderName : null;
        }

        FileDialog fileDialog = request.NewFile
            // The file is written when the task runs: nothing is created or replaced now.
            ? new SaveFileDialog { Title = Loc.T("Choose where to save the file"), OverwritePrompt = false }
            : new OpenFileDialog { Title = Loc.T("Choose a file") };
        fileDialog.Filter = Loc.T("All files") + " (*.*)|*.*";
        if (folder is not null) fileDialog.InitialDirectory = folder;
        if (name is not null) fileDialog.FileName = name;
        return fileDialog.ShowDialog(owner) == true ? fileDialog.FileName : null;
    }

    /// <summary>Where the dialog starts: the folder (and file name) of the field's current value, when that is a plain path.</summary>
    private static (string? Folder, string? Name) StartAt(PathPickRequest request)
    {
        var path = request.InitialPath?.Trim();
        // Values with variables ($folder$\a.txt) or wildcards are not paths the dialog can open.
        if (string.IsNullOrEmpty(path) || path.IndexOfAny(['$', '*', '?', '"', '<', '>', '|']) >= 0 || !Path.IsPathFullyQualified(path)) return (null, null);
        try
        {
            if (request.Folder) return (ExistingFolder(path), null);
            return (ExistingFolder(Path.GetDirectoryName(path)), Path.GetFileName(path) is { Length: > 0 } name ? name : null);
        }
        catch (Exception exception) when (exception is ArgumentException or IOException or NotSupportedException)
        {
            return (null, null);
        }
    }

    /// <summary>The folder, or its nearest existing parent.</summary>
    private static string? ExistingFolder(string? folder)
    {
        while (!string.IsNullOrEmpty(folder) && !Directory.Exists(folder)) folder = Path.GetDirectoryName(folder);
        return string.IsNullOrEmpty(folder) ? null : folder;
    }
}
