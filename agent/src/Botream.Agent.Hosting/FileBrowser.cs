namespace Botream.Agent.Hosting;

/// <summary>One row of a <see cref="DirectoryListing"/>. Names are camelCase on the wire.</summary>
public sealed record FileEntry(string Name, string Path, string Kind, long? Size, string? Modified);

/// <summary>A folder's contents (or the drives when <see cref="Path"/> is null).</summary>
public sealed record DirectoryListing(string? Path, string? Parent, IReadOnlyList<FileEntry> Entries, bool Truncated);

/// <summary>
/// Lists the agent machine's drives and folders for the editor's Browse button. Hidden and
/// system entries are left out; folders come first, then files, both by name.
/// </summary>
public static class FileBrowser
{
    /// <summary>Upper bound of entries sent for one folder.</summary>
    public const int MaxEntries = 2000;

    /// <summary>
    /// Lists <paramref name="path"/> (empty: the drives). With <paramref name="foldersOnly"/>
    /// files are left out. Throws <see cref="IOException"/> or
    /// <see cref="UnauthorizedAccessException"/> with a message suitable for the user.
    /// </summary>
    public static DirectoryListing List(string? path, bool foldersOnly)
    {
        if (string.IsNullOrWhiteSpace(path)) return Drives();

        var folder = new DirectoryInfo(Normalize(path));
        if (!folder.Exists) throw new DirectoryNotFoundException($"Folder not found: {folder.FullName}");

        var entries = new List<FileEntry>();
        var truncated = false;
        var options = new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.System };
        foreach (var item in folder.EnumerateFileSystemInfos("*", options))
        {
            var isFolder = item is DirectoryInfo;
            if (foldersOnly && !isFolder) continue;
            if (entries.Count == MaxEntries)
            {
                truncated = true;
                break;
            }
            entries.Add(new FileEntry(
                item.Name,
                item.FullName,
                isFolder ? "folder" : "file",
                item is FileInfo file ? file.Length : null,
                item.LastWriteTimeUtc.ToString("O")));
        }

        var sorted = entries
            .OrderBy(entry => entry.Kind == "folder" ? 0 : 1)
            .ThenBy(entry => entry.Name, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
        return new DirectoryListing(folder.FullName, folder.Parent?.FullName, sorted, truncated);
    }

    private static DirectoryListing Drives()
    {
        var drives = DriveInfo.GetDrives()
            .Where(drive => drive.IsReady)
            .Select(drive => new FileEntry(Label(drive), drive.RootDirectory.FullName, "drive", null, null))
            .ToList();
        return new DirectoryListing(null, null, drives, false);
    }

    /// <summary>"Local Disk (C:)" style names; the volume label is optional.</summary>
    private static string Label(DriveInfo drive)
    {
        var letter = drive.Name.TrimEnd('\\');
        string label;
        try
        {
            label = drive.VolumeLabel;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            label = string.Empty;
        }
        return string.IsNullOrWhiteSpace(label) ? letter : $"{label} ({letter})";
    }

    /// <summary>"C:" means the drive root, not the drive's current directory; environment variables are expanded.</summary>
    private static string Normalize(string path)
    {
        var expanded = Environment.ExpandEnvironmentVariables(path.Trim().Trim('"'));
        if (expanded.Length == 2 && expanded[1] == ':') expanded += System.IO.Path.DirectorySeparatorChar;
        return System.IO.Path.GetFullPath(expanded);
    }
}
