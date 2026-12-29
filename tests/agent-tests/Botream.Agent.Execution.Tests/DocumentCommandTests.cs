using System.Drawing;
using System.Drawing.Imaging;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Variables;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>
/// The document command with Windows' real PDF rendering and OCR (a scanned page is a picture in a
/// PDF) and a fake AI model: what is read, what is sent and how the answer becomes DSL data.
/// </summary>
public sealed class DocumentCommandTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-document").FullName;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private sealed class FakeAi(Func<AiRequest, object?> answer, Func<AiRequest, string?>? refuse = null) : IAiClient
    {
        public List<AiRequest> Calls { get; } = [];

        public Task<AiAnswer> AskAsync(AiRequest request, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Calls.Add(request);
            if (refuse?.Invoke(request) is { } reason) throw new InvalidOperationException(reason);
            return Task.FromResult(new AiAnswer("test-model", answer(request)));
        }
    }

    private static Dictionary<string, object?> Record(params (string Key, object? Value)[] values)
    {
        var record = ValueConverter.NewRecord();
        foreach (var (key, value) in values) record[key] = value;
        return record;
    }

    /// <summary>A PNG of black text lines on white, like a scanned page.</summary>
    private static byte[] ScannedPage(params string[] lines)
    {
        using var bitmap = new Bitmap(1240, 1754);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.Clear(Color.White);
            using var font = new Font("Arial", 36);
            for (var i = 0; i < lines.Length; i++) graphics.DrawString(lines[i], font, Brushes.Black, 100, 150 + i * 90);
        }
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        return stream.ToArray();
    }

    /// <summary>A PDF whose pages are only pictures (no text layer), as a scanner makes them.</summary>
    private string ScannedPdf(string name, params byte[][] pages)
    {
        var builder = new PdfDocumentBuilder();
        foreach (var picture in pages)
        {
            var page = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
            page.AddPng(picture, new UglyToad.PdfPig.Core.PdfRectangle(0, 0, 595, 842));
        }
        var path = Path.Combine(_folder, name);
        File.WriteAllBytes(path, builder.Build());
        return path;
    }

    private static bool OcrInstalled => new WindowsOcr().Languages.Count > 0;

    [Fact]
    public async Task Reads_a_scanned_pdf_with_ocr()
    {
        if (!OcrInstalled) return;
        var pdf = ScannedPdf("scan.pdf", ScannedPage("INVOICE INV-2041", "Total 1250.00"), ScannedPage("Thank you for your order"));

        var (result, context, log) = await RunAsync(
        [
            Cmd("document", P("action", "ocr"), P("file", pdf), P("output", "text")),
            Cmd("document", P("action", "pagecount"), P("file", pdf), P("output", "pages")),
        ], engine: CreateEngine(new DocumentExecutor(new WindowsDocumentImaging())));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        var text = Assert.IsType<string>(context.GetVariable("text"));
        Assert.Contains("--- Page 1 ---", text);
        Assert.Contains("INV-2041", text);
        Assert.Contains("--- Page 2 ---", text);
        Assert.Contains("order", text, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(2m, context.GetVariable("pages"));
        Assert.Contains("Document: 2 of 2 pages of scan.pdf read with OCR", log.Messages());
    }

    [Fact]
    public async Task Extracts_fields_and_a_table_from_a_scan_with_page_pictures()
    {
        if (!OcrInstalled) return;
        var pdf = ScannedPdf("invoice.pdf", ScannedPage("INVOICE INV-2041", "Paper 2 x 10.00", "Toner 1 x 55.50"));
        var ai = new FakeAi(_ => Record(
            ("InvoiceNo", "INV-2041"),
            ("Date", "2026-10-01"),
            ("Lines", new List<object?> { Record(("Item", "Paper"), ("Quantity", 2m)), Record(("Item", "Toner"), ("Quantity", 1m)) })));

        var (result, context, log) = await RunAsync(
        [
            Cmd("document", P("action", "extract"), P("file", pdf), P("fields", "InvoiceNo, Date:date, Lines:table(Item, Quantity:number)"), P("required", "InvoiceNo"), P("output", "invoice")),
        ], engine: CreateEngine(new DocumentExecutor(new WindowsDocumentImaging(), ai)));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        var request = Assert.Single(ai.Calls);
        Assert.Contains("INV-2041", request.Text);
        Assert.Equal("table", request.Fields[2].Type);
        Assert.Equal(["Item", "Quantity"], request.Fields[2].Columns!.Select(column => column.Name));
        Assert.Equal("image/jpeg", request.Picture?.ContentType);
        Assert.Contains("OCR", request.Instructions);

        var invoice = Assert.IsAssignableFrom<IDictionary<string, object?>>(context.GetVariable("invoice"));
        Assert.Equal(new DateTime(2026, 10, 1), invoice["Date"]);
        var lines = Assert.IsType<DataTableValue>(invoice["Lines"]);
        Assert.Equal(["Item", "Quantity"], lines.Columns);
        Assert.Equal(2, lines.Count);
    }

    [Fact]
    public async Task A_model_without_images_is_asked_again_with_the_text_only()
    {
        if (!OcrInstalled) return;
        var pdf = ScannedPdf("letter.pdf", ScannedPage("COMPLAINT ABOUT DELIVERY"));
        var ai = new FakeAi(_ => Record(("Label", "Complaint"), ("Confidence", 0.9m), ("Reason", "")), refuse: request => request.Picture is null ? null : "The model does not accept image input");

        var (result, context, log) = await RunAsync(
        [
            Cmd("document", P("action", "classify"), P("file", pdf), P("categories", "Invoice, Complaint"), P("output", "kind")),
        ], engine: CreateEngine(new DocumentExecutor(new WindowsDocumentImaging(), ai)));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(2, ai.Calls.Count);
        Assert.Null(ai.Calls[1].Picture);
        Assert.Equal("Complaint", Assert.IsAssignableFrom<IDictionary<string, object?>>(context.GetVariable("kind"))["Label"]);
    }

    [Fact]
    public async Task A_digital_pdf_is_read_from_its_text_layer_without_ocr_and_missing_required_fields_fail()
    {
        var pdf = Path.Combine(_folder, "digital.pdf");
        var builder = new PdfDocumentBuilder();
        var page = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
        page.AddText("Order 77 from Example Ltd, delivered on time", 12, new UglyToad.PdfPig.Core.PdfPoint(50, 700), builder.AddStandard14Font(Standard14Font.Helvetica));
        File.WriteAllBytes(pdf, builder.Build());
        var ai = new FakeAi(_ => Record(("OrderNo", "77"), ("Total", null)));

        var (result, _, log) = await RunAsync(
        [
            Cmd("document", P("action", "extract"), P("file", pdf), P("fields", "OrderNo, Total:number"), P("required", "OrderNo, Total"), P("vision", "false"), P("output", "order")),
        ], engine: CreateEngine(new DocumentExecutor(new WindowsDocumentImaging(), ai)));

        Assert.Contains("Required fields not found in digital.pdf: Total", result.Error?.Message);
        var request = Assert.Single(ai.Calls);
        Assert.Contains("Order 77", request.Text);
        Assert.Null(request.Picture);
        Assert.Null(request.Instructions);
        Assert.DoesNotContain(log.Messages(), line => line.Contains("read with OCR"));
    }

    [Fact]
    public void Table_fields_are_parsed_with_their_columns()
    {
        var fields = AiExecutor.ParseFields("No, Lines:table(Item, Qty:number, Due:date), Tags:list");
        Assert.Equal(["No", "Lines", "Tags"], fields.Select(field => field.Name));
        Assert.Equal([("Item", "text"), ("Qty", "number"), ("Due", "date")], fields[1].Columns!.Select(column => (column.Name, column.Type)));
        Assert.Throws<Botream.Agent.Execution.Engine.DslRuntimeException>(() => AiExecutor.ParseFields("Lines:table"));
    }
}
