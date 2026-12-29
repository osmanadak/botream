using System.Diagnostics;
using ClosedXML.Excel;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>A test that needs Microsoft Excel; skipped on machines without it.</summary>
public sealed class ExcelFactAttribute : FactAttribute
{
    public ExcelFactAttribute()
    {
        if (!ExcelAppSession.IsExcelInstalled) Skip = "Microsoft Excel is not installed on this machine";
    }
}

/// <summary>excel --engine:excel (Microsoft Excel through COM), and what both engines share.</summary>
[Collection("Excel")]
public sealed class ExcelAppTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-excel").FullName;

    public void Dispose()
    {
        try
        {
            Directory.Delete(_folder, recursive: true);
        }
        catch (IOException)
        {
            // A file Excel released late; the temp folder is cleaned up eventually.
        }
    }

    private string File(string name) => Path.Combine(_folder, name);

    private static Engine.ExecutionEngine DataEngine() => CreateEngine(new ExcelExecutor());

    private static CommandNode Excel(string action, params (string, string)[] parameters) => Cmd("excel", [P("action", action), .. parameters]);

    private string CreateOrders()
    {
        var path = File("orders.xlsx");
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

    private static HashSet<int> ExcelProcesses()
    {
        var processes = Process.GetProcessesByName("EXCEL");
        var ids = processes.Select(process => process.Id).ToHashSet();
        foreach (var process in processes) process.Dispose();
        return ids;
    }

    /// <summary>Excel processes started since <paramref name="before"/> that are still running a few seconds later.</summary>
    private static HashSet<int> LeftOver(HashSet<int> before)
    {
        for (var attempt = 0; attempt < 20; attempt++)
        {
            var left = ExcelProcesses();
            left.ExceptWith(before);
            if (left.Count == 0) return left;
            Thread.Sleep(500);
        }
        var still = ExcelProcesses();
        still.ExceptWith(before);
        return still;
    }

    // ─── Both engines ────────────────────────────────────────────────────

    [Fact]
    public async Task The_file_engine_reads_a_range_as_a_data_table_and_writes_tables_with_their_columns()
    {
        var orders = CreateOrders();
        var (result, context, log) = await RunAsync(
        [
            Excel("open", P("file", orders), P("session", "O")),
            Excel("readrange", P("session", "O"), P("output", "table")),
            Cmd("set", P("name", "empty"), P("type", "datatable"), P("value", """{"columns": ["A", "B"]}""")),
            Excel("createsheet", P("session", "O"), P("sheet", "Copy")),
            Excel("activatesheet", P("session", "O"), P("sheet", "Copy")),
            Excel("writerange", P("session", "O"), P("range", "A1"), P("data", "$empty$")),
            Excel("writerange", P("session", "O"), P("range", "D1"), P("data", "$table$")),
            Excel("close", P("session", "O"), P("save", "true")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        var table = Assert.IsType<DataTableValue>(context.GetVariable("table"));
        Assert.Equal(["Id", "Customer", "Total"], table.Columns);
        Assert.Equal(2, table.Count);
        using var saved = new XLWorkbook(orders);
        var copy = saved.Worksheet("Copy");
        Assert.Equal("B", copy.Cell("B1").GetText());
        Assert.Equal("Customer", copy.Cell("E1").GetText());
        Assert.Equal(20, copy.Cell("F3").GetDouble());
    }

    [Fact]
    public async Task Excel_only_actions_need_the_excel_engine()
    {
        var orders = CreateOrders();
        var (result, _, _) = await RunAsync([Excel("open", P("file", orders), P("session", "O")), Excel("runmacro", P("session", "O"), P("macro", "Fix"))], engine: DataEngine());
        Assert.Contains("needs Microsoft Excel: open the workbook with excel --action:open --engine:excel", result.Error!.Message);

        var (unknown, _, _) = await RunAsync([Excel("open", P("file", orders), P("session", "O"), P("engine", "libre"))], engine: DataEngine());
        Assert.Contains("Unknown --engine 'libre'", unknown.Error!.Message);
    }

    // ─── Microsoft Excel ─────────────────────────────────────────────────

    [ExcelFact]
    public async Task Excel_reads_writes_calculates_formats_exports_and_quits()
    {
        var orders = CreateOrders();
        var copy = File("out\\copy.xlsx");
        var pdf = File("out\\orders.pdf");
        var before = ExcelProcesses();
        var (result, context, log) = await RunAsync(
        [
            Excel("open", P("file", orders), P("session", "O"), P("engine", "excel"), P("visible", "false")),
            Excel("readcell", P("session", "O"), P("row", "2"), P("col", "B"), P("output", "customer")),
            Excel("writeformula", P("session", "O"), P("row", "4"), P("col", "C"), P("formula", "=SUM(C2:C3)")),
            Excel("readcell", P("session", "O"), P("row", "4"), P("col", "C"), P("output", "sum")),
            Excel("find", P("session", "O"), P("value", "ayse"), P("output", "found")),
            Excel("getrowcount", P("session", "O"), P("output", "rows")),
            Excel("getcolumncount", P("session", "O"), P("output", "columns")),
            Excel("readrow", P("session", "O"), P("row", "1"), P("output", "header")),
            Excel("readcolumn", P("session", "O"), P("col", "B"), P("output", "names")),
            Excel("readrange", P("session", "O"), P("range", "A1:C3"), P("output", "table")),
            Excel("createsheet", P("session", "O"), P("sheet", "Report")),
            Excel("getsheets", P("session", "O"), P("output", "sheets")),
            Excel("activatesheet", P("session", "O"), P("sheet", "Report")),
            Excel("writerange", P("session", "O"), P("range", "B2"), P("data", "$table$")),
            Excel("writecell", P("session", "O"), P("row", "6"), P("col", "A"), P("value", "007")),
            Excel("writecell", P("session", "O"), P("row", "6"), P("col", "B"), P("value", "42")),
            Excel("formatcell", P("session", "O"), P("range", "B2:D2"), P("bold", "true"), P("backcolor", "#FFFF00"), P("numberformat", "@")),
            Excel("autofit", P("session", "O")),
            Excel("insertrow", P("session", "O"), P("row", "2"), P("data", """$header$""")),
            Excel("deleterow", P("session", "O"), P("row", "2")),
            Excel("exportpdf", P("session", "O"), P("file", pdf)),
            Excel("saveas", P("session", "O"), P("file", copy)),
            Excel("close", P("session", "O")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message + "\n" + string.Join("\n", log.Messages()));
        Assert.Equal("Ali", context.GetVariable("customer"));
        Assert.Equal(30.5m, context.GetVariable("sum"));
        var found = (Dictionary<string, object?>)Assert.Single((List<object?>)context.GetVariable("found")!)!;
        Assert.Equal((3m, 2m, "B", "B3", "Ayse"), (found["Row"], found["Column"], found["ColumnLetter"], found["Address"], found["Value"]));
        Assert.Equal(4m, context.GetVariable("rows"));
        Assert.Equal(3m, context.GetVariable("columns"));
        Assert.Equal(new List<object?> { "Id", "Customer", "Total" }, context.GetVariable("header"));
        Assert.Equal(new List<object?> { "Customer", "Ali", "Ayse", null }, context.GetVariable("names"));
        var table = Assert.IsType<DataTableValue>(context.GetVariable("table"));
        Assert.Equal(["Id", "Customer", "Total"], table.Columns);
        Assert.Equal(10.5m, ((IDictionary<string, object?>)table[0]!)["Total"]);
        Assert.Equal(new List<object?> { "Orders", "Report" }, context.GetVariable("sheets"));

        Assert.True(System.IO.File.Exists(pdf));
        using (var stream = System.IO.File.OpenRead(pdf))
        {
            var start = new byte[4];
            stream.ReadExactly(start);
            Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(start));
        }

        using var saved = new XLWorkbook(copy);
        Assert.Equal("SUM(C2:C3)", saved.Worksheet("Orders").Cell("C4").FormulaA1);
        var report = saved.Worksheet("Report");
        Assert.Equal("Customer", report.Cell("C2").GetText());
        Assert.Equal(20, report.Cell("D4").GetDouble());
        Assert.Equal("007", report.Cell("A6").GetText());
        Assert.Equal(42, report.Cell("B6").GetDouble());
        Assert.True(report.Cell("B2").Style.Font.Bold);
        // The original file is unchanged (saveas wrote the copy).
        using var original = new XLWorkbook(orders);
        Assert.False(original.Worksheets.Contains("Report"));

        Assert.Empty(LeftOver(before));
    }

    [ExcelFact]
    public async Task Excel_names_a_macro_it_cannot_run()
    {
        var before = ExcelProcesses();
        var (missing, _, _) = await RunAsync(
        [
            Excel("open", P("file", CreateOrders()), P("session", "M"), P("engine", "excel"), P("visible", "false")),
            Excel("runmacro", P("session", "M"), P("macro", "Module1.NoSuchMacro"), P("args", "1, 2")),
        ], engine: DataEngine());
        Assert.Contains("The macro Module1.NoSuchMacro failed", missing.Error!.Message);
        Assert.Empty(LeftOver(before));
    }

    [ExcelFact]
    public async Task Excel_runs_macros_of_the_workbook()
    {
        var workbook = File("macros.xlsm");
        // Writing the test macro needs "Trust access to the VBA project object model" (Excel Trust Center); without it there is nothing to run.
        if (!TryCreateMacroWorkbook(workbook)) return;
        var before = ExcelProcesses();
        var (result, context, log) = await RunAsync(
        [
            Excel("open", P("file", workbook), P("session", "M"), P("engine", "excel"), P("visible", "false")),
            Excel("runmacro", P("session", "M"), P("macro", "Module1.Mark")),
            Excel("readcell", P("session", "M"), P("row", "1"), P("col", "A"), P("output", "marked")),
            Excel("runmacro", P("session", "M"), P("macro", "Twice"), P("args", "21"), P("output", "twice")),
            Excel("close", P("session", "M")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message + "\n" + string.Join("\n", log.Messages()));
        Assert.Equal("done", context.GetVariable("marked"));
        Assert.Equal(42m, context.GetVariable("twice"));
        Assert.Empty(LeftOver(before));
    }

    [ExcelFact]
    public async Task Excel_quits_when_the_task_fails_and_loops_over_rows()
    {
        var orders = CreateOrders();
        var before = ExcelProcesses();
        var (result, context, _) = await RunAsync(
        [
            Excel("open", P("file", orders), P("session", "O"), P("engine", "excel"), P("visible", "false")),
            Cmd("set", P("name", "sum"), P("type", "number"), P("value", "0")),
            Block("loop", [P("type", "excelrows"), P("session", "O"), P("variable", "row")],
            [
                Cmd("variable", P("action", "add"), P("name", "sum"), P("value", "$row.Total$")),
            ]),
            Excel("refreshall", P("session", "O")),
            Excel("readcell", P("session", "O"), P("row", "1"), P("col", "A"), P("output", "a")),
            Cmd("throw", P("message", "stop here")),
        ], engine: DataEngine());

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal("stop here", result.Error!.Message);
        Assert.Equal(30.5m, context.GetVariable("sum"));
        Assert.Empty(LeftOver(before));
    }

    [ExcelFact]
    public async Task Excel_creates_a_new_workbook()
    {
        var path = File("new\\made.xlsx");
        var (result, _, log) = await RunAsync(
        [
            Excel("open", P("file", path), P("session", "N"), P("engine", "excel"), P("visible", "false"), P("create", "true"), P("sheet", "Data")),
            Excel("writecell", P("session", "N"), P("row", "1"), P("col", "A"), P("value", "hello")),
            Excel("close", P("session", "N"), P("save", "true")),
        ], engine: DataEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message + "\n" + string.Join("\n", log.Messages()));
        using var saved = new XLWorkbook(path);
        Assert.Equal("hello", saved.Worksheet("Data").Cell("A1").GetText());
    }

    /// <summary>An .xlsm with Module1 (Sub Mark, Function Twice); false when Excel does not allow adding VBA code.</summary>
    private static bool TryCreateMacroWorkbook(string path)
    {
        var type = Type.GetTypeFromProgID("Excel.Application")!;
        dynamic app = Activator.CreateInstance(type)!;
        try
        {
            app.DisplayAlerts = false;
            dynamic workbook = app.Workbooks.Add();
            try
            {
                dynamic module = workbook.VBProject.VBComponents.Add(1);
                module.Name = "Module1";
                module.CodeModule.AddFromString("Sub Mark()\r\n    ActiveSheet.Range(\"A1\").Value = \"done\"\r\nEnd Sub\r\nFunction Twice(x)\r\n    Twice = x * 2\r\nEnd Function\r\n");
            }
            catch (System.Runtime.InteropServices.COMException)
            {
                workbook.Close(false);
                return false;
            }
            workbook.SaveAs(path, 52);
            workbook.Close(false);
            return true;
        }
        finally
        {
            app.Quit();
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(app);
            GC.Collect();
            GC.WaitForPendingFinalizers();
        }
    }
}
