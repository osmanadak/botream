using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

public sealed class FileBrowserTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-browse").FullName;

    public FileBrowserTests()
    {
        Directory.CreateDirectory(Path.Combine(_folder, "b-folder"));
        Directory.CreateDirectory(Path.Combine(_folder, "A-folder"));
        File.WriteAllText(Path.Combine(_folder, "a.txt"), "hello");
        File.WriteAllText(Path.Combine(_folder, "Z.csv"), "x");
        var hidden = Path.Combine(_folder, "hidden.txt");
        File.WriteAllText(hidden, "secret");
        File.SetAttributes(hidden, FileAttributes.Hidden);
    }

    [Fact]
    public void Lists_folders_first_then_files_without_hidden_entries()
    {
        var listing = FileBrowser.List(_folder, foldersOnly: false);

        Assert.Equal(_folder, listing.Path);
        Assert.Equal(Path.GetDirectoryName(_folder), listing.Parent);
        Assert.Equal(["A-folder", "b-folder", "a.txt", "Z.csv"], listing.Entries.Select(entry => entry.Name));
        Assert.Equal(["folder", "folder", "file", "file"], listing.Entries.Select(entry => entry.Kind));
        Assert.Equal(5, listing.Entries.Single(entry => entry.Name == "a.txt").Size);
        Assert.False(listing.Truncated);
    }

    [Fact]
    public void Folder_mode_leaves_files_out()
    {
        var listing = FileBrowser.List(_folder, foldersOnly: true);
        Assert.Equal(["A-folder", "b-folder"], listing.Entries.Select(entry => entry.Name));
    }

    [Fact]
    public void Empty_path_lists_the_drives()
    {
        var listing = FileBrowser.List("", foldersOnly: false);
        Assert.Null(listing.Path);
        Assert.Contains(listing.Entries, entry => entry.Kind == "drive" && entry.Path.StartsWith(Path.GetPathRoot(_folder)!, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void A_drive_letter_alone_means_its_root()
    {
        var root = Path.GetPathRoot(_folder)!;
        var listing = FileBrowser.List(root.TrimEnd('\\'), foldersOnly: true);
        Assert.Equal(root, listing.Path);
        Assert.Null(listing.Parent);
    }

    [Fact]
    public void Missing_folders_fail_with_a_readable_message()
    {
        var missing = Path.Combine(_folder, "nope");
        var exception = Assert.Throws<DirectoryNotFoundException>(() => FileBrowser.List(missing, foldersOnly: false));
        Assert.Equal($"Folder not found: {missing}", exception.Message);
    }

    public void Dispose() => Directory.Delete(_folder, recursive: true);
}
