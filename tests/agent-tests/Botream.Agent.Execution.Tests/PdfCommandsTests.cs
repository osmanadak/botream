using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary><c>pdf</c>: text, page counts and document info, and merging, extracting and splitting pages.</summary>
public sealed class PdfCommandsTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "botream-pdf-" + Guid.NewGuid().ToString("N"));

    public PdfCommandsTests() => Directory.CreateDirectory(_folder);

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private static Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunAsync(commands, engine: CreateEngine(new PdfExecutor()));

    /// <summary>A PDF with one page per text.</summary>
    private string CreatePdf(string name, params string[] pageTexts)
    {
        var builder = new PdfDocumentBuilder();
        var font = builder.AddStandard14Font(Standard14Font.Helvetica);
        foreach (var text in pageTexts)
        {
            builder.AddPage(PageSize.A4).AddText(text, 12, new PdfPoint(40, 700), font);
        }
        var path = Path.Combine(_folder, name);
        File.WriteAllBytes(path, builder.Build());
        return path;
    }

    private static string[] PageTexts(string path)
    {
        using var document = PdfDocument.Open(path);
        return document.GetPages().Select(page => page.Text.Trim()).ToArray();
    }

    [Fact]
    public async Task Reads_text_page_count_and_info()
    {
        var file = CreatePdf("invoice.pdf", "Invoice 2026-001", "Total 1250", "Thank you");
        var (result, context, log) = await Run(
            Cmd("pdf", P("action", "gettext"), P("file", file), P("output", "all")),
            Cmd("pdf", P("action", "gettext"), P("file", file), P("pages", "2"), P("output", "second")),
            Cmd("pdf", P("action", "gettext"), P("file", file), P("pages", "3,1"), P("output", "reordered")),
            Cmd("pdf", P("action", "getpagecount"), P("file", file), P("output", "count")),
            Cmd("pdf", P("action", "getinfo"), P("file", file), P("output", "info")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        var all = (string)context.GetVariable("all")!;
        Assert.Contains("Invoice 2026-001", all);
        Assert.True(all.IndexOf("Total 1250", StringComparison.Ordinal) < all.IndexOf("Thank you", StringComparison.Ordinal));
        Assert.Equal("Total 1250", context.GetVariable("second"));
        Assert.StartsWith("Thank you", (string)context.GetVariable("reordered")!);
        Assert.Equal(3m, context.GetVariable("count"));
        var info = (Dictionary<string, object?>)context.GetVariable("info")!;
        Assert.Equal(3m, info["PageCount"]);
        Assert.Equal(false, info["IsEncrypted"]);
    }

    [Fact]
    public async Task Merges_extracts_and_splits_pages()
    {
        var first = CreatePdf("a.pdf", "A1", "A2");
        var second = CreatePdf("b.pdf", "B1");
        var merged = Path.Combine(_folder, "out", "merged.pdf");
        var mergedFromList = Path.Combine(_folder, "out", "merged-list.pdf");
        var extracted = Path.Combine(_folder, "out", "extracted.pdf");
        var pages = Path.Combine(_folder, "pages");
        var (result, context, log) = await Run(
            Cmd("pdf", P("action", "merge"), P("files", $"{first}, {second}"), P("destination", merged)),
            Cmd("set", P("name", "files"), P("type", "list"), P("value", System.Text.Json.JsonSerializer.Serialize(new[] { second, first }))),
            Cmd("pdf", P("action", "merge"), P("files", "$files$"), P("destination", mergedFromList)),
            Cmd("pdf", P("action", "extractpages"), P("file", merged), P("pages", "3,2-"), P("destination", extracted)),
            Cmd("pdf", P("action", "split"), P("file", merged), P("folder", pages), P("output", "created")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(["A1", "A2", "B1"], PageTexts(merged));
        Assert.Equal(["B1", "A1", "A2"], PageTexts(mergedFromList));
        Assert.Equal(["B1", "A2", "B1"], PageTexts(extracted));
        var created = ((List<object?>)context.GetVariable("created")!).Cast<string>().ToList();
        Assert.Equal(["merged_1.pdf", "merged_2.pdf", "merged_3.pdf"], created.Select(Path.GetFileName));
        Assert.Equal(["A2"], PageTexts(created[1]));
    }

    [Theory]
    [InlineData("missing", "PDF file not found")]
    [InlineData("notpdf", "Not a readable PDF file")]
    [InlineData("beyond", "asks for page 5, but the PDF has 2 pages")]
    [InlineData("badpages", "Invalid --pages 'x-2'")]
    [InlineData("backwards", "'2-1' is not a page or range")]
    [InlineData("nofiles", "--files is empty")]
    public async Task Errors_say_what_is_wrong(string kind, string expected)
    {
        var file = CreatePdf("two.pdf", "one", "two");
        var text = Path.Combine(_folder, "notes.pdf");
        File.WriteAllText(text, "just text");
        var command = kind switch
        {
            "missing" => Cmd("pdf", P("action", "getpagecount"), P("file", Path.Combine(_folder, "nope.pdf")), P("output", "x")),
            "notpdf" => Cmd("pdf", P("action", "gettext"), P("file", text), P("output", "x")),
            "beyond" => Cmd("pdf", P("action", "gettext"), P("file", file), P("pages", "1-5"), P("output", "x")),
            "badpages" => Cmd("pdf", P("action", "gettext"), P("file", file), P("pages", "x-2"), P("output", "x")),
            "backwards" => Cmd("pdf", P("action", "extractpages"), P("file", file), P("pages", "2-1"), P("destination", Path.Combine(_folder, "o.pdf"))),
            _ => Cmd("pdf", P("action", "merge"), P("files", " "), P("destination", Path.Combine(_folder, "o.pdf"))),
        };
        var (result, _, _) = await Run(command);
        Assert.Contains(expected, result.Error!.Message);
    }
}
