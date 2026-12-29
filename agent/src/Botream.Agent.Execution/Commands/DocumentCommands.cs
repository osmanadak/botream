using System.Text;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;
using UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>document --action:ocr|extract|classify|ask|pagecount</c>: document understanding for scanned
/// and digital documents. The text comes from the PDF's text layer and, for pages without one
/// (scans), from Windows' OCR of the rendered page (<c>--ocr:auto|always|never</c>); pictures are
/// read with OCR. extract, classify and ask send that text, and with <c>--vision</c> pictures of the
/// first pages, to the AI model set up on the server (see <see cref="AiExecutor"/>); a model that
/// does not read images is asked again with the text only.
/// </summary>
public sealed class DocumentExecutor(IDocumentImaging? imaging = null, IAiClient? ai = null) : ICommandExecutor
{
    /// <summary>Pages rendered for OCR at this resolution (enough for 9-point print).</summary>
    public const int OcrDpi = 200;

    /// <summary>Pages sent as pictures at most, and their size.</summary>
    public const int MaxVisionPages = 3;
    private const int VisionSide = 1600;
    private const int VisionBytes = 1_400_000;

    /// <summary>A page with fewer letters than this in its text layer is taken as a scan.</summary>
    private const int MinTextLayerChars = 20;

    private static readonly HashSet<string> PictureFiles = new(StringComparer.OrdinalIgnoreCase) { ".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".gif" };

    public string CommandType => "document";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        if (action is not ("ocr" or "extract" or "classify" or "ask" or "pagecount")) throw new DslRuntimeException($"Unknown --action '{action}'. Use ocr, extract, classify, ask or pagecount");
        var path = FileSystem.FullPath(command, context, "file");
        if (!File.Exists(path)) throw new DslRuntimeException($"File not found: {path}");
        var extension = Path.GetExtension(path);
        var isPdf = extension.Equals(".pdf", StringComparison.OrdinalIgnoreCase);
        if (!isPdf && !PictureFiles.Contains(extension)) throw new DslRuntimeException($"--file: {extension} is not a document this command reads. Use a PDF or a picture (.png, .jpg, .tif, .bmp)");
        var password = command.Param("password") is null ? null : command.Text(context, "password");

        if (action == "pagecount")
        {
            var count = isPdf ? PageCount(path, password) : 1;
            Web.SetOutput(command, context, (decimal)count, required: true);
            return;
        }

        // Prepared before reading, so a wrong --fields fails without OCR work first.
        var prompt = action == "ask" ? command.Text(context, "prompt") : null;
        var fields = action == "extract" ? AiExecutor.ParseFields(command.Text(context, "fields")) : [];
        var categories = action == "classify" ? AiExecutor.ParseCategories(command.Text(context, "categories")) : [];
        var required = action == "extract" ? RequiredFields(command, context, fields) : [];
        if (action != "ocr" && ai is null) throw new CommandNotSupportedException("document --action:" + action + " needs a connection to the Botream server, which this agent does not have");

        var document = await ReadAsync(command, context, path, isPdf, password, wantPictures: action != "ocr" && command.Bool(context, "vision", true), cancellationToken);
        if (action == "ocr")
        {
            Web.SetOutput(command, context, document.Text, required: true);
            return;
        }

        if (string.IsNullOrWhiteSpace(document.Text) && document.Pictures.Count == 0) throw new DslRuntimeException($"No text was found in {Path.GetFileName(path)} (is it blank, or is the OCR language right? see --language)");
        var instructions = Instructions(command, context, document);
        var timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 180));
        var text = document.Text.Length > AiExecutor.MaxInputChars ? document.Text[..AiExecutor.MaxInputChars] : document.Text;
        if (text.Length < document.Text.Length) context.Log(ExecutionLogLevel.Warning, $"Document: the text has {document.Text.Length:N0} characters; only the first {AiExecutor.MaxInputChars:N0} are sent");

        AiRequest Request(bool withPictures) => new(action, prompt, instructions, fields, categories, string.IsNullOrWhiteSpace(text) ? null : text, Path.GetFileName(path), withPictures ? document.Pictures.FirstOrDefault() : null)
        {
            MorePictures = withPictures ? document.Pictures.Skip(1).ToList() : [],
        };

        AiAnswer answer;
        try
        {
            answer = await ai!.AskAsync(Request(document.Pictures.Count > 0), timeout, cancellationToken);
        }
        catch (InvalidOperationException exception) when (document.Pictures.Count > 0 && !string.IsNullOrWhiteSpace(text) && MentionsPictures(exception.Message))
        {
            // A model that does not read images: the text alone.
            context.Log(ExecutionLogLevel.Warning, $"Document: the AI model did not take the page pictures ({exception.Message}); asking with the text only");
            answer = await AskAsync(Request(false), timeout, cancellationToken);
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException($"AI: {exception.Message}");
        }

        var value = action == "extract" ? AiExecutor.TypedRecord(answer.Value, fields) : answer.Value;
        if (action == "extract")
        {
            var missing = required.Where(name => value is IDictionary<string, object?> record && IsEmpty(record[name])).ToList();
            if (missing.Count > 0)
            {
                Web.SetOutput(command, context, value, required: true);
                throw new DslRuntimeException($"Required fields not found in {Path.GetFileName(path)}: {string.Join(", ", missing)}");
            }
        }
        context.Log(ExecutionLogLevel.Info, $"Document {action} of {Path.GetFileName(path)} ({document.Summary}) answered by {answer.Model}{Describe(action, value)}");
        Web.SetOutput(command, context, value, required: true);
    }

    private async Task<AiAnswer> AskAsync(AiRequest request, TimeSpan timeout, CancellationToken cancellationToken)
    {
        try
        {
            return await ai!.AskAsync(request, timeout, cancellationToken);
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException($"AI: {exception.Message}");
        }
    }

    private static bool MentionsPictures(string message) =>
        message.Contains("image", StringComparison.OrdinalIgnoreCase) || message.Contains("vision", StringComparison.OrdinalIgnoreCase) || message.Contains("picture", StringComparison.OrdinalIgnoreCase);

    private sealed record DocumentContent(string Text, IReadOnlyList<AiPicture> Pictures, string Summary, int OcrPages);

    /// <summary>The text of the chosen pages (text layer or OCR) and, when asked, pictures of the first ones.</summary>
    private async Task<DocumentContent> ReadAsync(CommandNode command, TaskExecutionContext context, string path, bool isPdf, string? password, bool wantPictures, CancellationToken cancellationToken)
    {
        var mode = command.Text(context, "ocr", "auto").ToLowerInvariant();
        if (mode is not ("auto" or "always" or "never")) throw new DslRuntimeException($"Unknown --ocr '{mode}'. Use auto, always or never");
        var language = command.Param("language") is null ? null : command.Text(context, "language").Trim();
        if (string.IsNullOrEmpty(language)) language = null;

        try
        {
            if (!isPdf)
            {
                if (mode == "never") throw new DslRuntimeException("--ocr:never: a picture has no text layer; its text can only be read with OCR");
                var engine = imaging ?? throw new CommandNotSupportedException("Reading documents with OCR is not available on this agent");
                var bytes = await File.ReadAllBytesAsync(path, cancellationToken);
                var reading = await engine.ReadPictureAsync(bytes, language, cancellationToken);
                var pictures = wantPictures ? new List<AiPicture> { new("image/jpeg", engine.ToJpeg(bytes, VisionSide, VisionBytes)) } : [];
                return new DocumentContent(reading.Text, pictures, "1 picture, read with OCR", 1);
            }

            List<int> pages;
            var texts = new Dictionary<int, string>();
            using (var pdf = PdfExecutor.Open(path, password))
            {
                pages = PdfExecutor.Pages(command, context, pdf.NumberOfPages);
                if (mode != "always")
                {
                    foreach (var number in pages) texts[number] = ContentOrderTextExtractor.GetText(pdf.GetPage(number)).Trim();
                }
            }

            var toOcr = mode switch
            {
                "always" => pages,
                "never" => [],
                _ => pages.Where(number => texts[number].Count(char.IsLetterOrDigit) < MinTextLayerChars).ToList(),
            };
            var visionPages = wantPictures ? pages.Take(MaxVisionPages).ToList() : [];
            var rendered = new Dictionary<int, byte[]>();
            var needed = toOcr.Union(visionPages).ToList();
            if (needed.Count > 0)
            {
                var engine = imaging ?? throw new CommandNotSupportedException("Reading scanned pages is not available on this agent");
                var pictures = await engine.RenderPagesAsync(path, password, needed, OcrDpi, cancellationToken);
                for (var i = 0; i < needed.Count; i++) rendered[needed[i]] = pictures[i];
                foreach (var number in toOcr)
                {
                    texts[number] = (await engine.ReadPictureAsync(rendered[number], language, cancellationToken)).Text.Trim();
                }
            }

            var text = new StringBuilder();
            foreach (var number in pages)
            {
                if (pages.Count > 1) text.Append(text.Length > 0 ? "\n\n" : string.Empty).Append("--- Page ").Append(number).Append(" ---\n");
                text.Append(texts[number]);
            }
            var pagePictures = visionPages.Select(number => new AiPicture("image/jpeg", imaging!.ToJpeg(rendered[number], VisionSide, VisionBytes))).ToList();
            var summary = $"{pages.Count} page{(pages.Count == 1 ? "" : "s")}{(toOcr.Count > 0 ? $", {toOcr.Count} read with OCR" : string.Empty)}";
            if (toOcr.Count > 0) context.Log(ExecutionLogLevel.Info, $"Document: {toOcr.Count} of {pages.Count} pages of {Path.GetFileName(path)} read with OCR");
            return new DocumentContent(text.ToString().Trim(), pagePictures, summary, toOcr.Count);
        }
        catch (Exception exception) when (exception is InvalidOperationException or ArgumentException or FileNotFoundException)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }

    private static int PageCount(string path, string? password)
    {
        using var pdf = PdfExecutor.Open(path, password);
        return pdf.NumberOfPages;
    }

    /// <summary>The author's instructions, with a note that OCR text may hold recognition errors.</summary>
    private static string? Instructions(CommandNode command, TaskExecutionContext context, DocumentContent document)
    {
        var parts = new List<string>();
        if (document.OcrPages > 0) parts.Add("The text was read with OCR from a scanned document and may contain recognition errors; where pictures of the pages are attached, trust them over the text.");
        if (command.Param("instructions") is not null && command.Text(context, "instructions").Trim() is { Length: > 0 } instructions) parts.Add(instructions);
        return parts.Count == 0 ? null : string.Join(" ", parts);
    }

    private static List<string> RequiredFields(CommandNode command, TaskExecutionContext context, IReadOnlyList<AiField> fields)
    {
        if (command.Param("required") is null) return [];
        var names = new List<string>();
        foreach (var name in command.Text(context, "required").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var field = fields.FirstOrDefault(candidate => candidate.Name.Equals(name, StringComparison.OrdinalIgnoreCase))
                ?? throw new DslRuntimeException($"--required: {name} is not one of the --fields");
            names.Add(field.Name);
        }
        return names;
    }

    private static bool IsEmpty(object? value) => value switch
    {
        null => true,
        string text => text.Trim().Length == 0,
        System.Collections.ICollection collection => collection.Count == 0,
        _ => false,
    };

    private static string Describe(string action, object? value) => action switch
    {
        "classify" when value is IDictionary<string, object?> record => $": {ValueConverter.ToText(record.TryGetValue("Label", out var label) ? label : null)}",
        "extract" when value is IDictionary<string, object?> record => $": {record.Count(entry => !IsEmpty(entry.Value))} of {record.Count} fields found",
        _ => string.Empty,
    };
}
