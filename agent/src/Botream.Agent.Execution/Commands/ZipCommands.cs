using System.Collections;
using System.IO.Compression;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>zip --action:compress|extract|list</c>. Compressed files go into the archive under their
/// name, folders under their name with everything inside them.
/// </summary>
public sealed class ZipExecutor : ICommandExecutor
{
    public string CommandType => "zip";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "compress":
                Compress(Sources(command, context), FileSystem.FullPath(command, context, "destination"), cancellationToken);
                break;
            case "extract":
            {
                var file = ExistingArchive(command, context);
                var destination = FileSystem.FullPath(command, context, "destination");
                Directory.CreateDirectory(destination);
                try
                {
                    ZipFile.ExtractToDirectory(file, destination, overwriteFiles: command.Bool(context, "overwrite", true));
                }
                catch (IOException exception) when (exception is not FileNotFoundException and not DirectoryNotFoundException)
                {
                    throw new DslRuntimeException($"Could not extract {file}: {exception.Message}");
                }
                catch (InvalidDataException)
                {
                    throw new DslRuntimeException($"Not a readable zip file: {file}");
                }
                break;
            }
            case "list":
            {
                var file = ExistingArchive(command, context);
                try
                {
                    using var archive = ZipFile.OpenRead(file);
                    Web.SetOutput(command, context, archive.Entries.Select(entry => (object?)entry.FullName).ToList(), required: true);
                }
                catch (InvalidDataException)
                {
                    throw new DslRuntimeException($"Not a readable zip file: {file}");
                }
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown zip action '{command.Param("action")}'");
        }
        return Task.CompletedTask;
    }

    private static string ExistingArchive(CommandNode command, TaskExecutionContext context)
    {
        var file = FileSystem.FullPath(command, context, "file");
        return File.Exists(file) ? file : throw new DslRuntimeException($"Zip file not found: {file}");
    }

    /// <summary><c>--source</c>: a file, a folder, a list variable or paths separated by commas.</summary>
    private static List<string> Sources(CommandNode command, TaskExecutionContext context)
    {
        var sources = (command.Value(context, "source") switch
        {
            string text => Credentials.SplitList(text),
            IEnumerable items => items.Cast<object?>().Select(ValueConverter.ToText).Where(item => item.Length > 0),
            var other => [ValueConverter.ToText(other)],
        }).Select(Path.GetFullPath).ToList();
        if (sources.Count == 0) throw new DslRuntimeException("--source is empty: nothing to compress");
        foreach (var source in sources)
        {
            if (!File.Exists(source) && !Directory.Exists(source)) throw new DslRuntimeException($"File or folder not found: {source}");
        }
        return sources;
    }

    private static void Compress(List<string> sources, string destination, CancellationToken cancellationToken)
    {
        FileSystem.EnsureParent(destination);
        // Written next to the destination first: a failed run leaves no half archive, and an
        // archive inside a folder being compressed does not swallow itself.
        var temporary = destination + ".tmp-" + Guid.NewGuid().ToString("N");
        try
        {
            using (var archive = ZipFile.Open(temporary, ZipArchiveMode.Create))
            {
                foreach (var source in sources)
                {
                    if (File.Exists(source))
                    {
                        Add(archive, source, Path.GetFileName(source), destination, temporary);
                        continue;
                    }
                    var parent = Path.GetDirectoryName(source.TrimEnd('\\', '/')) ?? source;
                    var files = Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories).ToList();
                    // An empty folder still appears in the archive.
                    if (files.Count == 0) archive.CreateEntry(Path.GetRelativePath(parent, source).Replace('\\', '/') + "/");
                    foreach (var file in files)
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        Add(archive, file, Path.GetRelativePath(parent, file), destination, temporary);
                    }
                }
            }
            File.Move(temporary, destination, overwrite: true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }

    private static void Add(ZipArchive archive, string file, string entryName, string destination, string temporary)
    {
        if (file.Equals(destination, StringComparison.OrdinalIgnoreCase) || file.Equals(temporary, StringComparison.OrdinalIgnoreCase)) return;
        archive.CreateEntryFromFile(file, entryName.Replace('\\', '/'), CompressionLevel.Optimal);
    }
}
