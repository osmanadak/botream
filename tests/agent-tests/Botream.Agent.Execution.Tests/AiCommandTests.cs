using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Variables;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>The ai command against a fake model: what is sent (input, file, fields) and how the answer becomes DSL data.</summary>
public sealed class AiCommandTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-ai").FullName;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private sealed class FakeAi(Func<AiRequest, object?> answer) : IAiClient
    {
        public List<(AiRequest Request, TimeSpan Timeout)> Calls { get; } = [];

        public Task<AiAnswer> AskAsync(AiRequest request, TimeSpan timeout, CancellationToken cancellationToken)
        {
            Calls.Add((request, timeout));
            return Task.FromResult(new AiAnswer("test-model", answer(request)));
        }
    }

    private static Dictionary<string, object?> Record(params (string Key, object? Value)[] values)
    {
        var record = ValueConverter.NewRecord();
        foreach (var (key, value) in values) record[key] = value;
        return record;
    }

    [Fact]
    public async Task Asks_with_the_input_and_stores_the_answer()
    {
        var ai = new FakeAi(_ => "A customer complains about a late delivery.");
        var (result, context, log) = await RunAsync(
        [
            Cmd("set", P("name", "mail"), P("type", "record"), P("value", """{"Subject":"Late","Body":"Where is my order?"}""")),
            Cmd("ai", P("action", "ask"), P("prompt", "Summarize in one sentence"), P("input", "$mail$"), P("output", "summary"), P("timeout", "45")),
        ], engine: CreateEngine(new AiExecutor(ai)));

        Assert.Null(result.Error);
        Assert.Equal("A customer complains about a late delivery.", context.GetVariable("summary"));
        var (request, timeout) = Assert.Single(ai.Calls);
        Assert.Equal(("ask", "Summarize in one sentence"), (request.Action, request.Prompt));
        Assert.Contains("\"Body\":\"Where is my order?\"", request.Text);
        Assert.Equal(TimeSpan.FromSeconds(45), timeout);
        Assert.Contains("AI ask answered by test-model", log.Messages());
    }

    [Fact]
    public async Task Extracts_typed_fields_from_a_pdf()
    {
        var pdf = Path.Combine(_folder, "invoice.pdf");
        var builder = new PdfDocumentBuilder();
        var page = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
        var font = builder.AddStandard14Font(Standard14Font.Helvetica);
        page.AddText("Invoice INV-17 dated 2026-10-01, total 1.250,00 EUR", 12, new UglyToad.PdfPig.Core.PdfPoint(50, 700), font);
        File.WriteAllBytes(pdf, builder.Build());

        var ai = new FakeAi(_ => Record(("InvoiceNo", "INV-17"), ("Date", "2026-10-01"), ("Total", 1250m)));
        var (result, context, log) = await RunAsync(
        [
            Cmd("ai", P("action", "extract"), P("file", pdf), P("fields", "InvoiceNo, Date:date, Total:number, Supplier"), P("instructions", "Amounts in EUR"), P("output", "invoice")),
        ], engine: CreateEngine(new AiExecutor(ai)));

        Assert.Null(result.Error);
        var request = Assert.Single(ai.Calls).Request;
        Assert.Contains("INV-17", request.Text);
        Assert.Equal("invoice.pdf", request.Source);
        Assert.Equal("Amounts in EUR", request.Instructions);
        Assert.Equal(["InvoiceNo:text", "Date:date", "Total:number", "Supplier:text"], request.Fields.Select(field => $"{field.Name}:{field.Type}"));
        var invoice = (IDictionary<string, object?>)context.GetVariable("invoice")!;
        Assert.Equal(new DateTime(2026, 10, 1), invoice["Date"]);
        Assert.Equal(1250m, invoice["Total"]);
        Assert.Null(invoice["Supplier"]);
        Assert.Contains("AI extract answered by test-model: 3 of 4 fields found", log.Messages());
    }

    [Fact]
    public async Task Classifies_a_picture()
    {
        var picture = Path.Combine(_folder, "scan.png");
        File.WriteAllBytes(picture, [0x89, 0x50, 0x4E, 0x47]);
        var ai = new FakeAi(_ => Record(("Label", "Invoice"), ("Confidence", 0.9m), ("Reason", "Has a total")));
        var (result, context, _) = await RunAsync(
        [
            Cmd("ai", P("action", "classify"), P("file", picture), P("categories", "Invoice, Complaint, Invoice, Other"), P("output", "kind")),
        ], engine: CreateEngine(new AiExecutor(ai)));

        Assert.Null(result.Error);
        var request = Assert.Single(ai.Calls).Request;
        Assert.Equal(["Invoice", "Complaint", "Other"], request.Categories);
        Assert.Equal("image/png", request.Picture!.ContentType);
        Assert.Null(request.Text);
        Assert.Equal("Invoice", ((IDictionary<string, object?>)context.GetVariable("kind")!)["Label"]);
    }

    [Theory]
    [InlineData("extract", "fields", "Total:money", "unknown type 'money'")]
    [InlineData("extract", "fields", "Invoice No", "'Invoice No' is not a valid field name")]
    [InlineData("classify", "categories", "Invoice", "at least two categories")]
    public async Task Explains_wrong_parameters(string action, string param, string value, string expected)
    {
        var ai = new FakeAi(_ => null);
        var (result, _, _) = await RunAsync([Cmd("ai", P("action", action), P(param, value), P("input", "x"), P("output", "o"))], engine: CreateEngine(new AiExecutor(ai)));
        Assert.Contains(expected, result.Error!.Message);
        Assert.Empty(ai.Calls);
    }

    [Fact]
    public async Task Needs_something_to_read_a_readable_file_and_a_server()
    {
        var ai = new FakeAi(_ => null);
        var (empty, _, _) = await RunAsync([Cmd("ai", P("action", "extract"), P("fields", "A"), P("output", "o"))], engine: CreateEngine(new AiExecutor(ai)));
        Assert.Contains("needs --input or --file", empty.Error!.Message);

        var word = Path.Combine(_folder, "letter.docx");
        File.WriteAllText(word, "x");
        var (unsupported, _, _) = await RunAsync([Cmd("ai", P("action", "ask"), P("prompt", "?"), P("file", word), P("output", "o"))], engine: CreateEngine(new AiExecutor(ai)));
        Assert.Contains(".docx files cannot be read by the model", unsupported.Error!.Message);

        var (offline, _, _) = await RunAsync([Cmd("ai", P("action", "ask"), P("prompt", "?"), P("output", "o"))], engine: CreateEngine(new AiExecutor()));
        Assert.Contains("needs a connection to the Botream server", offline.Error!.Message);
    }

    [Fact]
    public async Task Server_refusals_fail_the_step_with_their_reason()
    {
        var ai = new FakeAi(_ => throw new InvalidOperationException("The ai command is turned off under Administration → Settings → AI"));
        var (result, _, _) = await RunAsync([Cmd("ai", P("action", "ask"), P("prompt", "?"), P("output", "o"))], engine: CreateEngine(new AiExecutor(ai)));
        Assert.Equal("AI: The ai command is turned off under Administration → Settings → AI", result.Error!.Message.Split(" (line")[0]);
    }
}
