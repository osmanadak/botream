using System.Collections;
using System.Globalization;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor;
using UglyToad.PdfPig.Exceptions;
using UglyToad.PdfPig.Writer;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>pdf --action:gettext|getpagecount|getinfo|merge|extractpages|split</c> with PdfPig: no PDF
/// program is needed. Text comes from the document's text layer; scanned pages have none.
/// </summary>
public sealed class PdfExecutor : ICommandExecutor
{
    public string CommandType => "pdf";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "gettext":
            {
                using var document = Open(command, context);
                var pages = Pages(command, context, document.NumberOfPages);
                var texts = new List<string>(pages.Count);
                foreach (var number in pages)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    texts.Add(ContentOrderTextExtractor.GetText(document.GetPage(number)).Trim());
                }
                Web.SetOutput(command, context, string.Join(Environment.NewLine + Environment.NewLine, texts), required: true);
                break;
            }
            case "getpagecount":
            {
                using var document = Open(command, context);
                Web.SetOutput(command, context, (decimal)document.NumberOfPages, required: true);
                break;
            }
            case "getinfo":
            {
                using var document = Open(command, context);
                Web.SetOutput(command, context, Info(document), required: true);
                break;
            }
            case "merge":
            {
                var files = Files(command, context);
                var builder = new PdfDocumentBuilder();
                foreach (var file in files)
                {
                    using var document = Open(file, password: null);
                    AddPages(builder, document, Enumerable.Range(1, document.NumberOfPages), cancellationToken);
                }
                Write(command, context, builder);
                break;
            }
            case "extractpages":
            {
                using var document = Open(command, context);
                var builder = new PdfDocumentBuilder();
                AddPages(builder, document, Pages(command, context, document.NumberOfPages), cancellationToken);
                Write(command, context, builder);
                break;
            }
            case "split":
            {
                var source = FileSystem.FullPath(command, context, "file");
                var folder = FileSystem.FullPath(command, context, "folder");
                using var document = Open(command, context);
                Directory.CreateDirectory(folder);
                // Padded page numbers keep the files in page order when listed by name.
                var digits = document.NumberOfPages.ToString(CultureInfo.InvariantCulture).Length;
                var created = new List<object?>(document.NumberOfPages);
                for (var number = 1; number <= document.NumberOfPages; number++)
                {
                    var builder = new PdfDocumentBuilder();
                    AddPages(builder, document, [number], cancellationToken);
                    var target = Path.Combine(folder, $"{Path.GetFileNameWithoutExtension(source)}_{number.ToString(CultureInfo.InvariantCulture).PadLeft(digits, '0')}.pdf");
                    File.WriteAllBytes(target, builder.Build());
                    created.Add(target);
                }
                Web.SetOutput(command, context, created);
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown pdf action '{command.Param("action")}'");
        }
        return Task.CompletedTask;
    }

    private static PdfDocument Open(CommandNode command, TaskExecutionContext context) =>
        Open(FileSystem.FullPath(command, context, "file"), command.Param("password") is null ? null : command.Text(context, "password"));

    internal static PdfDocument Open(string path, string? password)
    {
        if (!File.Exists(path)) throw new DslRuntimeException($"PDF file not found: {path}");
        try
        {
            return password is null ? PdfDocument.Open(path) : PdfDocument.Open(path, new ParsingOptions { Password = password });
        }
        catch (PdfDocumentEncryptedException)
        {
            throw new DslRuntimeException(password is null
                ? $"The PDF is password protected; give its password with --password: {path}"
                : $"The password does not open the PDF: {path}");
        }
        catch (Exception exception) when (exception is PdfDocumentFormatException or InvalidOperationException or ArgumentException)
        {
            throw new DslRuntimeException($"Not a readable PDF file: {path} ({exception.Message})");
        }
    }

    /// <summary>
    /// <c>--pages</c>: numbers and ranges separated by commas, in the order written
    /// (<c>1-3,5</c>, <c>4-</c> to the last page). Empty or missing means every page.
    /// </summary>
    internal static List<int> Pages(CommandNode command, TaskExecutionContext context, int pageCount)
    {
        var text = command.Param("pages") is null ? string.Empty : command.Text(context, "pages").Trim();
        if (text.Length == 0) return Enumerable.Range(1, pageCount).ToList();

        var pages = new List<int>();
        foreach (var part in text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var dash = part.IndexOf('-');
            var first = Number(dash < 0 ? part : part[..dash], text);
            var last = dash < 0 ? first : part[(dash + 1)..].Trim().Length == 0 ? pageCount : Number(part[(dash + 1)..], text);
            if (first < 1 || last < first) throw new DslRuntimeException($"Invalid --pages '{text}': '{part}' is not a page or range");
            if (last > pageCount) throw new DslRuntimeException($"--pages '{text}' asks for page {last}, but the PDF has {pageCount} page{(pageCount == 1 ? "" : "s")}");
            pages.AddRange(Enumerable.Range(first, last - first + 1));
        }
        return pages;
    }

    private static int Number(string text, string pages) =>
        int.TryParse(text.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var number)
            ? number
            : throw new DslRuntimeException($"Invalid --pages '{pages}'. Use page numbers and ranges such as 1-3,5 or 4-");

    /// <summary><c>--files</c>: a list variable, or paths separated by commas.</summary>
    private static List<string> Files(CommandNode command, TaskExecutionContext context)
    {
        var files = (command.Value(context, "files") switch
        {
            string text => Credentials.SplitList(text),
            IEnumerable items => items.Cast<object?>().Select(ValueConverter.ToText).Where(item => item.Length > 0),
            var other => [ValueConverter.ToText(other)],
        }).Select(Path.GetFullPath).ToList();
        return files.Count > 0 ? files : throw new DslRuntimeException("--files is empty: nothing to merge");
    }

    private static void AddPages(PdfDocumentBuilder builder, PdfDocument document, IEnumerable<int> pages, CancellationToken cancellationToken)
    {
        foreach (var number in pages)
        {
            cancellationToken.ThrowIfCancellationRequested();
            builder.AddPage(document, number);
        }
    }

    private static void Write(CommandNode command, TaskExecutionContext context, PdfDocumentBuilder builder)
    {
        var destination = FileSystem.FullPath(command, context, "destination");
        FileSystem.EnsureParent(destination);
        File.WriteAllBytes(destination, builder.Build());
    }

    private static Dictionary<string, object?> Info(PdfDocument document)
    {
        var information = document.Information;
        var record = ValueConverter.NewRecord();
        record["PageCount"] = (decimal)document.NumberOfPages;
        record["Title"] = information.Title ?? string.Empty;
        record["Author"] = information.Author ?? string.Empty;
        record["Subject"] = information.Subject ?? string.Empty;
        record["Keywords"] = information.Keywords ?? string.Empty;
        record["Creator"] = information.Creator ?? string.Empty;
        record["Producer"] = information.Producer ?? string.Empty;
        record["CreatedDate"] = information.GetCreatedDateTimeOffset()?.LocalDateTime;
        record["ModifiedDate"] = information.GetModifiedDateTimeOffset()?.LocalDateTime;
        record["IsEncrypted"] = document.IsEncrypted;
        return record;
    }
}
