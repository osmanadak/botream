using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary><c>json</c> on web service responses: paths, edits, files and data tables.</summary>
public sealed class JsonCommandsTests : IDisposable
{
    private const string Orders = """
        {
          "page": 1,
          "data": {
            "orders": [
              { "id": 7, "customer": { "name": "Ayşe", "city": "İzmir" }, "total": 12.5, "tags": ["new"] },
              { "id": 8, "customer": { "name": "Mehmet" }, "total": 40, "paid": true }
            ]
          },
          "first name": "x"
        }
        """;

    private readonly string _folder = Path.Combine(Path.GetTempPath(), "botream-json-" + Guid.NewGuid().ToString("N"));

    public JsonCommandsTests() => Directory.CreateDirectory(_folder);

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private static Task<(Core.Models.ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunAsync(commands, new Dictionary<string, object?> { ["body"] = Orders }, CreateEngine(new JsonExecutor()));

    [Fact]
    public async Task Reads_values_counts_and_keys_by_path()
    {
        var (result, context, log) = await Run(
            Cmd("input", P("name", "body"), P("type", "string")),
            Cmd("json", P("action", "parse"), P("text", "$body$"), P("output", "doc")),
            Cmd("set", P("name", "i"), P("type", "number"), P("value", "1")),
            Cmd("json", P("action", "getvalue"), P("source", "$doc$"), P("path", "data.orders[0].customer.name"), P("output", "name")),
            Cmd("json", P("action", "getvalue"), P("source", "$doc$"), P("path", "$.data.orders[$i$].total"), P("output", "total")),
            Cmd("json", P("action", "getvalue"), P("source", "$doc$"), P("path", "[\"first name\"]"), P("output", "spaced")),
            Cmd("json", P("action", "getvalue"), P("source", "$doc$"), P("path", "Data.Orders[1].Customer.City"), P("default", "unknown"), P("output", "city")),
            Cmd("json", P("action", "getvalue"), P("source", "$body$"), P("path", "data.orders"), P("output", "orders")),
            Cmd("json", P("action", "count"), P("source", "$doc$"), P("path", "data.orders"), P("output", "count")),
            Cmd("json", P("action", "keys"), P("source", "$doc.data.orders[0]$"), P("output", "keys")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal("Ayşe", context.GetVariable("name"));
        Assert.Equal(40m, context.GetVariable("total"));
        Assert.Equal("x", context.GetVariable("spaced"));
        Assert.Equal("unknown", context.GetVariable("city"));
        Assert.Equal(2, ((List<object?>)context.GetVariable("orders")!).Count);
        Assert.Equal(2m, context.GetVariable("count"));
        Assert.Equal(["id", "customer", "total", "tags"], (List<object?>)context.GetVariable("keys")!);
    }

    [Fact]
    public async Task Builds_edits_and_writes_json()
    {
        var file = Path.Combine(_folder, "out", "request.json");
        var (result, context, log) = await Run(
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "customer.name"), P("value", "Ali")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "items[0].sku"), P("value", "A-1")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "items[1]"), P("value", "B-2")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "draft"), P("value", "true")),
            Cmd("json", P("action", "remove"), P("name", "request"), P("path", "draft")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "total"), P("value", "12.5")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "zip"), P("value", "034")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "code"), P("value", "34000"), P("valuetype", "string")),
            Cmd("json", P("action", "setvalue"), P("name", "request"), P("path", "urgent"), P("value", "false")),
            Cmd("json", P("action", "stringify"), P("source", "$request$"), P("output", "text")),
            Cmd("json", P("action", "writefile"), P("source", "$request$"), P("file", file)),
            Cmd("json", P("action", "readfile"), P("file", file), P("output", "reread")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal("""{"customer":{"name":"Ali"},"items":[{"sku":"A-1"},"B-2"],"total":12.5,"zip":"034","code":"34000","urgent":false}""", context.GetVariable("text"));
        Assert.Contains("\n", File.ReadAllText(file)); // indented by default
        Assert.Equal("Ali", JsonData.Get(context.GetVariable("reread"), "customer.name"));
    }

    [Fact]
    public async Task Arrays_of_objects_become_data_tables()
    {
        var (result, context, log) = await Run(
            Cmd("input", P("name", "body"), P("type", "string")),
            Cmd("json", P("action", "todatatable"), P("source", "$body$"), P("path", "data.orders"), P("output", "table")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        var rows = ((List<object?>)context.GetVariable("table")!).Cast<Dictionary<string, object?>>().ToList();
        Assert.Equal(["id", "customer.name", "customer.city", "total", "tags", "paid"], rows[0].Keys);
        Assert.Equal("İzmir", rows[0]["customer.city"]);
        Assert.Equal("[\"new\"]", rows[0]["tags"]);
        Assert.Null(rows[1]["customer.city"]); // every row has every column
        Assert.Equal(true, rows[1]["paid"]);
    }

    [Theory]
    [InlineData("parse", "Invalid JSON (line 1")]
    [InlineData("missing", "JSON path 'data.orders[5]': 'data.orders' has no item [5] (an array of 2)")]
    [InlineData("wrongkey", "JSON path 'data.invoices': 'data' has no key 'invoices' (an object with keys orders)")]
    [InlineData("badpath", "Invalid JSON path 'data[x]'")]
    [InlineData("table", "Expected a JSON array of objects, found a number")]
    public async Task Errors_say_what_is_wrong(string kind, string expected)
    {
        CommandNode command = kind switch
        {
            "parse" => Cmd("json", P("action", "parse"), P("text", "{\"a\": }"), P("output", "x")),
            "missing" => Cmd("json", P("action", "getvalue"), P("source", "$body$"), P("path", "data.orders[5]"), P("output", "x")),
            "wrongkey" => Cmd("json", P("action", "getvalue"), P("source", "$body$"), P("path", "data.invoices"), P("output", "x")),
            "badpath" => Cmd("json", P("action", "getvalue"), P("source", "$body$"), P("path", "data[x]"), P("output", "x")),
            _ => Cmd("json", P("action", "todatatable"), P("source", "$body$"), P("path", "page"), P("output", "x")),
        };
        var (result, _, _) = await Run(Cmd("input", P("name", "body"), P("type", "string")), command);
        Assert.Contains(expected, result.Error!.Message);
    }

    [Fact]
    public void Serialized_text_keeps_turkish_letters_readable()
    {
        Assert.Equal("""{"şehir":"İzmir"}""", JsonData.Serialize(new Dictionary<string, object?> { ["şehir"] = "İzmir" }));
        Assert.Throws<DslRuntimeException>(() => JsonData.Remove(new Dictionary<string, object?>(), ""));
    }
}
