using ClosedXML.Excel;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public sealed class ExcelXmlTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-data").FullName;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private string File(string name) => Path.Combine(_folder, name);

    private static Engine.ExecutionEngine DataEngine() => CreateEngine(new ExcelExecutor(), new XmlExecutor());

    private string CreateOrders()
    {
        var path = File("test.xlsx");
        using var workbook = new XLWorkbook();
        var sheet = workbook.Worksheets.Add("Orders");
        sheet.Cell("A1").Value = "Id";
        sheet.Cell("B1").Value = "Customer";
        sheet.Cell("C1").Value = "Total";
        sheet.Cell("A2").Value = 1;
        sheet.Cell("B2").Value = "Ali";
        sheet.Cell("C2").Value = 10.5;
        sheet.Cell("A3").Value = 2;
        sheet.Cell("B3").Value = "Ayse";
        sheet.Cell("C3").Value = 20;
        workbook.SaveAs(path);
        return path;
    }

    [Fact]
    public async Task Formulas_are_written_and_calculated_and_values_are_found()
    {
        var orders = CreateOrders();
        var (result, context, log) = await RunAsync(
        [
            Cmd("excel", P("action", "open"), P("file", orders), P("session", "Orders")),
            Cmd("excel", P("action", "writeformula"), P("session", "Orders"), P("row", "4"), P("col", "C"), P("formula", "=SUM(C2:C3)")),
            Cmd("excel", P("action", "readcell"), P("session", "Orders"), P("row", "4"), P("col", "C"), P("output", "sum")),
            Cmd("excel", P("action", "find"), P("session", "Orders"), P("value", "ayse"), P("output", "exact")),
            Cmd("excel", P("action", "find"), P("session", "Orders"), P("value", "a"), P("col", "B"), P("match", "contains"), P("output", "inColumn")),
            Cmd("excel", P("action", "find"), P("session", "Orders"), P("value", "20"), P("output", "number")),
            Cmd("excel", P("action", "find"), P("session", "Orders"), P("value", "nobody"), P("output", "none")),
            Cmd("excel", P("action", "close"), P("session", "Orders"), P("save", "true")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal(30.5m, context.GetVariable("sum"));
        var exact = (Dictionary<string, object?>)Assert.Single((List<object?>)context.GetVariable("exact")!)!;
        Assert.Equal((3m, 2m, "B", "B3", "Ayse"), (exact["Row"], exact["Column"], exact["ColumnLetter"], exact["Address"], exact["Value"]));
        Assert.Equal(["B2", "B3"], ((List<object?>)context.GetVariable("inColumn")!).Select(cell => ((Dictionary<string, object?>)cell!)["Address"]));
        Assert.Equal("C3", ((Dictionary<string, object?>)Assert.Single((List<object?>)context.GetVariable("number")!)!)["Address"]);
        Assert.Empty((List<object?>)context.GetVariable("none")!);

        using var saved = new XLWorkbook(orders);
        Assert.Equal("SUM(C2:C3)", saved.Worksheet("Orders").Cell("C4").FormulaA1);
    }

    [Fact]
    public async Task Two_workbooks_are_open_at_once_under_their_session_names()
    {
        var orders = CreateOrders();
        var report = File("out\\report.xlsx");
        Directory.CreateDirectory(Path.GetDirectoryName(report)!);
        var (result, context, log) = await RunAsync(
        [
            Cmd("excel", P("action", "open"), P("file", orders), P("session", "Orders")),
            Cmd("excel", P("action", "open"), P("file", report), P("session", "Report"), P("sheet", "Summary"), P("create", "true")),
            Cmd("excel", P("action", "readcell"), P("session", "Orders"), P("row", "2"), P("col", "B"), P("output", "customer")),
            Cmd("excel", P("action", "readcell"), P("session", "orders"), P("row", "3"), P("col", "3"), P("output", "total")),
            Cmd("excel", P("action", "getrowcount"), P("session", "Orders"), P("output", "rows")),
            Cmd("excel", P("action", "readrange"), P("session", "Orders"), P("output", "table")),
            Cmd("excel", P("action", "writerange"), P("session", "Report"), P("range", "A1"), P("data", "$table$")),
            Cmd("excel", P("action", "writecell"), P("session", "Report"), P("row", "4"), P("col", "A"), P("value", "007")),
            Cmd("excel", P("action", "writecell"), P("session", "Report"), P("row", "4"), P("col", "B"), P("value", "42")),
            Cmd("excel", P("action", "formatcell"), P("session", "Report"), P("range", "A1:C1"), P("bold", "true"), P("backcolor", "#FFFF00")),
            Cmd("excel", P("action", "close"), P("session", "Report"), P("save", "true")),
            Cmd("excel", P("action", "close"), P("session", "Orders")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("Ali", context.GetVariable("customer"));
        Assert.Equal(20m, context.GetVariable("total"));
        Assert.Equal(3m, context.GetVariable("rows"));
        var table = (List<object?>)context.GetVariable("table")!;
        Assert.Equal(2, table.Count);
        Assert.Equal("Ayse", ((Dictionary<string, object?>)table[1]!)["Customer"]);

        using var saved = new XLWorkbook(report);
        var sheet = saved.Worksheet("Summary");
        Assert.Equal("Customer", sheet.Cell("B1").GetText());
        Assert.Equal(10.5, sheet.Cell("C2").GetDouble());
        Assert.Equal("007", sheet.Cell("A4").GetText());
        Assert.Equal(42, sheet.Cell("B4").GetDouble());
        Assert.True(sheet.Cell("A1").Style.Font.Bold);
    }

    [Fact]
    public async Task Excel_rows_loop_yields_records_and_can_write_back()
    {
        var orders = CreateOrders();
        var (result, context, log) = await RunAsync(
        [
            Cmd("excel", P("action", "open"), P("file", orders), P("session", "Orders")),
            Cmd("set", P("name", "sum"), P("type", "number"), P("value", "0")),
            Block("loop", [P("type", "excelrows"), P("session", "Orders"), P("variable", "row")],
            [
                Cmd("variable", P("action", "add"), P("name", "sum"), P("value", "$row.Total$")),
                Cmd("excel", P("action", "writecell"), P("session", "Orders"), P("row", "$row.RowNumber$"), P("col", "D"), P("value", "done $row.Customer$")),
            ]),
            Cmd("excel", P("action", "save"), P("session", "Orders")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal(30.5m, context.GetVariable("sum"));
        using var saved = new XLWorkbook(orders);
        Assert.Equal("done Ayse", saved.Worksheet(1).Cell("D3").GetText());
    }

    [Fact]
    public async Task Session_errors_are_clear()
    {
        var orders = CreateOrders();
        var (unknown, _, _) = await RunAsync([Cmd("excel", P("action", "readcell"), P("session", "Nope"), P("row", "1"), P("col", "A"), P("output", "x"))], engine: DataEngine());
        Assert.Contains("No open excel session named 'Nope'", unknown.Error!.Message);

        var (duplicate, _, _) = await RunAsync(
        [
            Cmd("excel", P("action", "open"), P("file", orders), P("session", "A")),
            Cmd("excel", P("action", "open"), P("file", orders), P("session", "a")),
        ], engine: DataEngine());
        Assert.Contains("already open", duplicate.Error!.Message);

        var (missing, _, _) = await RunAsync([Cmd("excel", P("action", "open"), P("file", File("none.xlsx")), P("session", "X"))], engine: DataEngine());
        Assert.Contains("--create:true", missing.Error!.Message);
    }

    [Fact]
    public async Task Xml_sessions_read_edit_and_save()
    {
        var input = File("orders.xml");
        System.IO.File.WriteAllText(input, """
            <Orders xmlns:x="urn:extra">
              <Order id="1"><Customer>Ali</Customer><Total>10.5</Total></Order>
              <Order id="2" cancelled="true"><Customer>Ayse</Customer><Total>20</Total></Order>
            </Orders>
            """);
        var output = File("report.xml");
        var (result, context, log) = await RunAsync(
        [
            Cmd("xml", P("action", "open"), P("file", input), P("session", "Orders")),
            Cmd("xml", P("action", "create"), P("session", "Report"), P("root", "Report")),
            Cmd("xml", P("action", "getvalue"), P("session", "Orders"), P("xpath", "/Orders/Order[1]/Customer"), P("output", "customer")),
            Cmd("xml", P("action", "getvalue"), P("session", "Orders"), P("xpath", "sum(/Orders/Order/Total)"), P("output", "sum")),
            Cmd("xml", P("action", "getattribute"), P("session", "Orders"), P("xpath", "/Orders/Order[2]"), P("attribute", "id"), P("output", "id")),
            Cmd("xml", P("action", "getnodes"), P("session", "Orders"), P("xpath", "/Orders/Order"), P("output", "orders")),
            Cmd("xml", P("action", "deletenode"), P("session", "Orders"), P("xpath", "/Orders/Order[@cancelled='true']")),
            Cmd("xml", P("action", "count"), P("session", "Orders"), P("xpath", "/Orders/Order"), P("output", "left")),
            Cmd("xml", P("action", "setvalue"), P("session", "Orders"), P("xpath", "/Orders/Order/@id"), P("value", "A1")),
            Cmd("xml", P("action", "addnode"), P("session", "Report"), P("xpath", "/Report"), P("name", "Customer"), P("value", "$customer$")),
            Cmd("xml", P("action", "setattribute"), P("session", "Report"), P("xpath", "/Report/Customer"), P("attribute", "vip"), P("value", "yes")),
            Cmd("xml", P("action", "getxml"), P("session", "Report"), P("xpath", "/Report/Customer"), P("output", "fragment")),
            Cmd("xml", P("action", "saveas"), P("session", "Report"), P("file", output)),
            Cmd("xml", P("action", "close"), P("session", "Orders"), P("save", "true")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("Ali", context.GetVariable("customer"));
        Assert.Equal(30.5m, context.GetVariable("sum"));
        Assert.Equal("2", context.GetVariable("id"));
        var orders = (List<object?>)context.GetVariable("orders")!;
        Assert.Equal("true", ((Dictionary<string, object?>)orders[1]!)["cancelled"]);
        Assert.Equal(1m, context.GetVariable("left"));
        Assert.Equal("<Customer vip=\"yes\">Ali</Customer>", context.GetVariable("fragment"));
        Assert.Contains("<Customer vip=\"yes\">Ali</Customer>", System.IO.File.ReadAllText(output));
        var saved = System.IO.File.ReadAllText(input);
        Assert.Contains("id=\"A1\"", saved);
        Assert.DoesNotContain("Ayse", saved);
    }

    [Fact]
    public async Task Xml_default_namespace_is_available_as_ns()
    {
        var (result, context, log) = await RunAsync(
        [
            Cmd("xml", P("action", "create"), P("session", "Inv"), P("text", "<Invoice xmlns=\"urn:inv\"><Total>5</Total></Invoice>")),
            Cmd("xml", P("action", "getvalue"), P("session", "Inv"), P("xpath", "/ns:Invoice/ns:Total"), P("output", "total")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("5", context.GetVariable("total"));
    }
}
