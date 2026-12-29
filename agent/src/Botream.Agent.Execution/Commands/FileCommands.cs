using System.Text;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

internal static class FileSystem
{
    public static string FullPath(CommandNode command, TaskExecutionContext context, string name) =>
        Path.GetFullPath(command.Text(context, name));

    public static Encoding Encoding(CommandNode command, TaskExecutionContext context)
    {
        var name = command.Text(context, "encoding", "utf-8");
        try
        {
            // UTF-8 without a BOM; other names (utf-16, windows-1254, ...) as .NET knows them.
            return name.Equals("utf-8", StringComparison.OrdinalIgnoreCase) || name.Equals("utf8", StringComparison.OrdinalIgnoreCase)
                ? new UTF8Encoding(false)
                : System.Text.Encoding.GetEncoding(name);
        }
        catch (ArgumentException)
        {
            throw new DslRuntimeException($"Unknown encoding '{name}'");
        }
    }

    public static void EnsureParent(string path)
    {
        var directory = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
    }

    /// <summary><c>--newname</c> is a name only, never a path.</summary>
    public static string Renamed(string path, CommandNode command, TaskExecutionContext context)
    {
        var newName = command.Text(context, "newname");
        if (newName.IndexOfAny(['\\', '/', ':']) >= 0) throw new DslRuntimeException("--newname must be a name, not a path");
        return Path.Combine(Path.GetDirectoryName(path)!, newName);
    }
}

/// <summary><c>file --action:copy|move|rename|delete|exists|getinfo|read|write|append|tobase64|frombase64|wait</c></summary>
public sealed class FileExecutor : ICommandExecutor
{
    public string CommandType => "file";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "copy":
            case "move":
                var source = FileSystem.FullPath(command, context, "source");
                var destination = FileSystem.FullPath(command, context, "destination");
                if (!File.Exists(source)) throw new DslRuntimeException($"File not found: {source}");
                // A destination that is an existing folder receives the file under its own name.
                if (Directory.Exists(destination)) destination = Path.Combine(destination, Path.GetFileName(source));
                var overwrite = command.Bool(context, "overwrite", false);
                if (!overwrite && File.Exists(destination)) throw new DslRuntimeException($"File already exists: {destination}. Use --overwrite:true");
                FileSystem.EnsureParent(destination);
                if (command.Param("action")!.Equals("copy", StringComparison.OrdinalIgnoreCase)) File.Copy(source, destination, overwrite);
                else File.Move(source, destination, overwrite);
                break;
            case "rename":
                var path = ExistingFile(command, context);
                File.Move(path, FileSystem.Renamed(path, command, context));
                break;
            case "delete":
                var doomed = FileSystem.FullPath(command, context, "path");
                if (File.Exists(doomed)) File.Delete(doomed);
                else context.Log(ExecutionLogLevel.Warning, $"File to delete does not exist: {doomed}");
                break;
            case "exists":
                Web.SetOutput(command, context, File.Exists(FileSystem.FullPath(command, context, "path")), required: true);
                break;
            case "getinfo":
                Web.SetOutput(command, context, ExecutionEngine.FileRecord(new FileInfo(ExistingFile(command, context))), required: true);
                break;
            case "read":
                Web.SetOutput(command, context, await File.ReadAllTextAsync(ExistingFile(command, context), FileSystem.Encoding(command, context), cancellationToken), required: true);
                break;
            case "write":
            case "append":
                var target = FileSystem.FullPath(command, context, "path");
                var content = ValueConverter.ToText(command.Value(context, "content"));
                var append = command.Param("action")!.Equals("append", StringComparison.OrdinalIgnoreCase)
                    || command.Text(context, "mode", "overwrite").Equals("append", StringComparison.OrdinalIgnoreCase);
                FileSystem.EnsureParent(target);
                if (append) await File.AppendAllTextAsync(target, content, FileSystem.Encoding(command, context), cancellationToken);
                else await File.WriteAllTextAsync(target, content, FileSystem.Encoding(command, context), cancellationToken);
                break;
            case "tobase64":
                Web.SetOutput(command, context, Convert.ToBase64String(await File.ReadAllBytesAsync(ExistingFile(command, context), cancellationToken)), required: true);
                break;
            case "frombase64":
                var file = FileSystem.FullPath(command, context, "path");
                var bytes = FromBase64(ValueConverter.ToText(command.Value(context, "content")));
                FileSystem.EnsureParent(file);
                await File.WriteAllBytesAsync(file, bytes, cancellationToken);
                context.Log(ExecutionLogLevel.Debug, $"{bytes.Length} bytes written to {file}");
                break;
            case "wait":
                await WaitForFileAsync(FileSystem.FullPath(command, context, "path"), TimeSpan.FromSeconds((double)command.Number(context, "timeout", 60)), cancellationToken);
                break;
            default:
                throw new DslRuntimeException($"Unknown file action '{command.Param("action")}'");
        }
    }

    /// <summary>
    /// The bytes of a Base64 text as APIs send it: line breaks and spaces are ignored, a data URL
    /// prefix (<c>data:application/pdf;base64,</c>) is dropped and URL-safe Base64 (- and _) works.
    /// </summary>
    internal static byte[] FromBase64(string text)
    {
        var data = text.Trim();
        if (data.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && data.IndexOf(',') is var comma and > 0) data = data[(comma + 1)..];
        var clean = new StringBuilder(data.Length + 3);
        foreach (var character in data)
        {
            if (char.IsWhiteSpace(character)) continue;
            clean.Append(character switch { '-' => '+', '_' => '/', _ => character });
        }
        while (clean.Length % 4 != 0) clean.Append('=');
        try
        {
            return Convert.FromBase64String(clean.ToString());
        }
        catch (FormatException)
        {
            throw new DslRuntimeException("--content is not valid Base64 text");
        }
    }

    private static string ExistingFile(CommandNode command, TaskExecutionContext context)
    {
        var path = FileSystem.FullPath(command, context, "path");
        return File.Exists(path) ? path : throw new DslRuntimeException($"File not found: {path}");
    }

    /// <summary>Waits until the file exists and is no longer being written (it can be opened exclusively).</summary>
    private static async Task WaitForFileAsync(string path, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (true)
        {
            if (File.Exists(path))
            {
                try
                {
                    using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None)) return;
                }
                catch (IOException)
                {
                    // Still being written by another process.
                }
            }
            if (DateTime.UtcNow >= deadline) throw new DslRuntimeException($"File did not become available within {timeout.TotalSeconds:0.##}s: {path}");
            await Task.Delay(250, cancellationToken);
        }
    }
}

/// <summary><c>folder --action:create|empty|copy|move|rename|delete|exists|getinfo|listfiles|listfolders</c></summary>
public sealed class FolderExecutor : ICommandExecutor
{
    public string CommandType => "folder";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "create":
                Directory.CreateDirectory(FileSystem.FullPath(command, context, "path"));
                break;
            case "empty":
                var folder = new DirectoryInfo(ExistingFolder(command, context, "path"));
                foreach (var file in folder.EnumerateFiles()) file.Delete();
                foreach (var directory in folder.EnumerateDirectories()) directory.Delete(recursive: true);
                break;
            case "copy":
                var source = ExistingFolder(command, context, "source");
                var copyTarget = FileSystem.FullPath(command, context, "destination");
                if (IsInside(copyTarget, source)) throw new DslRuntimeException("Cannot copy a folder into itself");
                CopyFolder(source, copyTarget, cancellationToken);
                break;
            case "move":
                var moveSource = ExistingFolder(command, context, "source");
                var moveTarget = FileSystem.FullPath(command, context, "destination");
                if (Directory.Exists(moveTarget)) throw new DslRuntimeException($"Destination folder already exists: {moveTarget}");
                FileSystem.EnsureParent(moveTarget);
                if (string.Equals(Path.GetPathRoot(moveSource), Path.GetPathRoot(moveTarget), StringComparison.OrdinalIgnoreCase))
                {
                    Directory.Move(moveSource, moveTarget);
                }
                else
                {
                    // Directory.Move cannot cross volumes.
                    CopyFolder(moveSource, moveTarget, cancellationToken);
                    Directory.Delete(moveSource, recursive: true);
                }
                break;
            case "rename":
                var path = ExistingFolder(command, context, "path");
                Directory.Move(path, FileSystem.Renamed(path, command, context));
                break;
            case "delete":
                var doomed = FileSystem.FullPath(command, context, "path");
                if (!Directory.Exists(doomed))
                {
                    context.Log(ExecutionLogLevel.Warning, $"Folder to delete does not exist: {doomed}");
                    break;
                }
                var force = command.Bool(context, "force", false);
                if (!force && Directory.EnumerateFileSystemEntries(doomed).Any())
                {
                    throw new DslRuntimeException($"Folder is not empty: {doomed}. Use --force:true to delete its contents too");
                }
                Directory.Delete(doomed, recursive: force);
                break;
            case "exists":
                Web.SetOutput(command, context, Directory.Exists(FileSystem.FullPath(command, context, "path")), required: true);
                break;
            case "getinfo":
                Web.SetOutput(command, context, ExecutionEngine.FolderRecord(new DirectoryInfo(ExistingFolder(command, context, "path"))), required: true);
                break;
            case "listfiles":
            case "listfolders":
                var root = ExistingFolder(command, context, "path");
                var option = command.Bool(context, "subfolder", false) ? SearchOption.AllDirectories : SearchOption.TopDirectoryOnly;
                var files = command.Param("action")!.Equals("listfiles", StringComparison.OrdinalIgnoreCase);
                var entries = files
                    ? Directory.EnumerateFiles(root, command.Text(context, "filter", "*.*"), option)
                    : Directory.EnumerateDirectories(root, "*", option);
                // Lists of paths: easy to loop over and to pass to file commands.
                Web.SetOutput(command, context, entries.Order(StringComparer.OrdinalIgnoreCase).Select(entry => (object?)entry).ToList(), required: true);
                break;
            default:
                throw new DslRuntimeException($"Unknown folder action '{command.Param("action")}'");
        }
        return Task.CompletedTask;
    }

    private static string ExistingFolder(CommandNode command, TaskExecutionContext context, string name)
    {
        var path = FileSystem.FullPath(command, context, name);
        return Directory.Exists(path) ? path : throw new DslRuntimeException($"Folder not found: {path}");
    }

    private static bool IsInside(string path, string folder) =>
        (path.TrimEnd('\\') + "\\").StartsWith(folder.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);

    private static void CopyFolder(string source, string destination, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source))
        {
            cancellationToken.ThrowIfCancellationRequested();
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), overwrite: true);
        }
        foreach (var directory in Directory.EnumerateDirectories(source))
        {
            CopyFolder(directory, Path.Combine(destination, Path.GetFileName(directory)), cancellationToken);
        }
    }
}
