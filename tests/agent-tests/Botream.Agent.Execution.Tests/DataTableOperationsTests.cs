using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>datatable --action:join, distinct, groupby, addcolumn --value, lookup and aggregate (run as the variable command).</summary>
public class DataTableOperationsTests
{
    private const string Customers = """{"columns": ["Id", "Name", "City"], "rows": [[1, "Ali", "Ankara"], [2, "Veli", "İzmir"], [3, "Ayşe", "Bursa"]]}""";
    private const string Orders = """{"columns": ["OrderId", "CustomerId", "Amount", "Name"], "rows": [[10, 1, 100.5, "Pen"], [11, "2", 50, "Book"], [12, 1, 20, "Ink"], [13, 9, 5, "Cup"]]}""";
    private const string Sales = """{"columns": ["Department", "Employee", "Amount", "Date"], "rows": [["Sales", "Ali", 100, "2026-01-05"], ["IT", "Veli", 50, "2026-02-01"], ["Sales", "Ayşe", 25.5, "2026-03-10"], ["sales", "Can", null, "2026-01-01"]]}""";

    private static CommandNode Table(string name, string literal) => Cmd("set", P("name", name), P("type", "datatable"), P("value", literal));

    private static CommandNode Var(string action, params (string, string)[] parameters) => Cmd("variable", [P("action", action), .. parameters]);

    /// <summary>The node as the server sends it when --value holds a formula.</summary>
    private static CommandNode WithFormula(CommandNode node) =>
        new() { Id = node.Id, Type = node.Type, Line = node.Line, Params = node.Params, Formulas = ["value"] };

    private static async Task<TaskExecutionContext> Run(params CommandNode[] commands)
    {
        var (result, context, log) = await RunAsync(commands);
        Assert.True(result.Error is null, result.Error?.Message + "\n" + string.Join("\n", log.Messages()));
        return context;
    }

    private static async Task<string> Fails(params CommandNode[] commands)
    {
        var (result, _, _) = await RunAsync(commands);
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        return result.Error!.Message;
    }

    private static DataTableValue TableOf(TaskExecutionContext context, string name) => Assert.IsType<DataTableValue>(context.GetVariable(name));

    private static object? CellOf(DataTableValue table, int row, string column) => ((IDictionary<string, object?>)table[row]!)[column];

    [Fact]
    public async Task Join_matches_rows_inner_left_and_full()
    {
        var context = await Run(
            Table("orders", Orders),
            Table("customers", Customers),
            Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "customerid=ID"), P("output", "inner")),
            Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "CustomerId=Id"), P("type", "left"), P("output", "left")),
            Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "CustomerId=Id"), P("type", "full"), P("output", "full")));

        var inner = TableOf(context, "inner");
        // The right table's Name clashes with the left one: Name_2.
        Assert.Equal(["OrderId", "CustomerId", "Amount", "Name", "Id", "Name_2", "City"], inner.Columns);
        Assert.Equal([10m, 11m, 12m], inner.Select(row => ((IDictionary<string, object?>)row!)["OrderId"]));
        // "2" (text) matches 2 (number).
        Assert.Equal("Veli", CellOf(inner, 1, "Name_2"));
        Assert.Equal("Pen", CellOf(inner, 0, "Name"));

        var left = TableOf(context, "left");
        Assert.Equal(4, left.Count);
        Assert.Null(CellOf(left, 3, "Name_2"));
        Assert.Equal("Cup", CellOf(left, 3, "Name"));

        var full = TableOf(context, "full");
        Assert.Equal(5, full.Count);
        Assert.Equal("Ayşe", CellOf(full, 4, "Name_2"));
        Assert.Null(CellOf(full, 4, "OrderId"));
        // The original tables are not changed.
        Assert.Equal(4, TableOf(context, "orders").Columns.Count);
    }

    [Fact]
    public async Task Join_on_a_shared_column_keeps_it_once_and_fills_it_for_unmatched_right_rows()
    {
        var context = await Run(
            Table("a", """{"columns": ["Code", "Qty"], "rows": [["X1", 2], ["X2", 3]]}"""),
            Table("b", """{"columns": ["code", "Price"], "rows": [["x1", 10], ["X3", 7]]}"""),
            Var("join", P("name", "a"), P("with", "$b$"), P("on", "Code"), P("type", "full"), P("output", "joined")));

        var joined = TableOf(context, "joined");
        Assert.Equal(["Code", "Qty", "Price"], joined.Columns);
        Assert.Equal(3, joined.Count);
        Assert.Equal(10m, CellOf(joined, 0, "Price"));
        Assert.Null(CellOf(joined, 1, "Price"));
        Assert.Equal("X3", CellOf(joined, 2, "Code"));
    }

    [Fact]
    public async Task Join_problems_are_named()
    {
        var setup = new[] { Table("orders", Orders), Table("customers", Customers) };
        Assert.Contains("$customers$ has no column 'CustomerNo'", await Fails([.. setup, Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "CustomerId=CustomerNo"))]));
        Assert.Contains("$orders$ has no column 'Customer'", await Fails([.. setup, Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "Customer=Id"))]));
        Assert.Contains("Unknown join --type 'outer'", await Fails([.. setup, Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "CustomerId=Id"), P("type", "outer"))]));
        Assert.Contains("--with: $nothing$ is not a data table", await Fails([.. setup, Cmd("set", P("name", "nothing"), P("value", "x")), Var("join", P("name", "orders"), P("with", "$nothing$"), P("on", "Id"))]));
    }

    [Fact]
    public async Task Joining_empty_tables_gives_an_empty_table_with_the_columns()
    {
        var context = await Run(
            Table("orders", """{"columns": ["OrderId", "CustomerId"]}"""),
            Table("customers", Customers),
            Var("join", P("name", "orders"), P("with", "$customers$"), P("on", "CustomerId=Id"), P("type", "left"), P("output", "joined")));

        var joined = TableOf(context, "joined");
        Assert.Empty(joined);
        Assert.Equal(["OrderId", "CustomerId", "Id", "Name", "City"], joined.Columns);
    }

    [Fact]
    public async Task The_list_join_still_makes_text()
    {
        var context = await Run(
            Cmd("set", P("name", "items"), P("type", "list"), P("value", """["a", "b"]""")),
            Var("join", P("name", "items"), P("separator", "-"), P("output", "text")));
        Assert.Equal("a-b", context.GetVariable("text"));
    }

    [Fact]
    public async Task Distinct_keeps_the_first_row_of_each()
    {
        var context = await Run(
            Table("people", """{"columns": ["Email", "Name"], "rows": [["a@x.com", "Ali"], ["A@X.com ", "Ali K"], ["b@x.com", "Veli"], ["b@x.com", "Veli"]]}"""),
            Var("distinct", P("name", "people"), P("output", "all")),
            Var("distinct", P("name", "people"), P("columns", "email"), P("output", "byEmail")),
            Table("empty", """{"columns": ["A"]}"""),
            Var("distinct", P("name", "empty"), P("output", "none")));

        Assert.Equal(3, TableOf(context, "all").Count);
        var byEmail = TableOf(context, "byEmail");
        Assert.Equal(2, byEmail.Count);
        Assert.Equal("Ali", CellOf(byEmail, 0, "Name"));
        Assert.Empty(TableOf(context, "none"));
        Assert.Equal(["A"], TableOf(context, "none").Columns);
        Assert.Contains("has no column 'Phone'", await Fails(Table("t", Customers), Var("distinct", P("name", "t"), P("columns", "Name, Phone"))));
    }

    [Fact]
    public async Task Group_by_calculates_every_aggregate()
    {
        var context = await Run(
            Table("sales", Sales),
            Var("groupby", P("name", "sales"), P("columns", "department"),
                P("aggregates", "Total=sum(Amount), Orders=count(), People=count(Amount), Avg=avg(Amount), Last=max(Date), Earliest=min(Date), First=first(Employee), LastName=last(Employee), sum(Amount)"),
                P("output", "summary")));

        var summary = TableOf(context, "summary");
        Assert.Equal(["Department", "Total", "Orders", "People", "Avg", "Last", "Earliest", "First", "LastName", "Sum_Amount"], summary.Columns);
        Assert.Equal(2, summary.Count);
        // "sales" belongs to "Sales" (text ignores case); the group keeps the first row's value.
        Assert.Equal("Sales", CellOf(summary, 0, "Department"));
        Assert.Equal(125.5m, CellOf(summary, 0, "Total"));
        Assert.Equal(3m, CellOf(summary, 0, "Orders"));
        Assert.Equal(2m, CellOf(summary, 0, "People"));
        Assert.Equal(62.75m, CellOf(summary, 0, "Avg"));
        Assert.Equal("2026-03-10", CellOf(summary, 0, "Last"));
        Assert.Equal("2026-01-01", CellOf(summary, 0, "Earliest"));
        Assert.Equal("Ali", CellOf(summary, 0, "First"));
        Assert.Equal("Can", CellOf(summary, 0, "LastName"));
        Assert.Equal(125.5m, CellOf(summary, 0, "Sum_Amount"));
        Assert.Equal("IT", CellOf(summary, 1, "Department"));
        Assert.Equal(50m, CellOf(summary, 1, "Total"));
    }

    [Fact]
    public async Task Group_by_problems_and_empty_tables()
    {
        var context = await Run(
            Table("empty", """{"columns": ["Department", "Amount"]}"""),
            Var("groupby", P("name", "empty"), P("columns", "Department"), P("aggregates", "Total=sum(Amount)"), P("output", "summary")),
            Table("sales", Sales),
            Var("groupby", P("name", "sales"), P("columns", "Department, Employee"), P("output", "pairs")));
        Assert.Empty(TableOf(context, "summary"));
        Assert.Equal(["Department", "Total"], TableOf(context, "summary").Columns);
        Assert.Equal(4, TableOf(context, "pairs").Count);

        Assert.Contains("has no column 'Price'", await Fails(Table("t", Sales), Var("groupby", P("name", "t"), P("columns", "Department"), P("aggregates", "Total=sum(Price)"))));
        Assert.Contains("unknown function 'median'", await Fails(Table("t", Sales), Var("groupby", P("name", "t"), P("columns", "Department"), P("aggregates", "M=median(Amount)"))));
        Assert.Contains("is not Name=function(Column)", await Fails(Table("t", Sales), Var("groupby", P("name", "t"), P("columns", "Department"), P("aggregates", "Total sum Amount"))));
        Assert.Contains("sum(Employee): 'Ali' is not a number",await Fails(Table("t", Sales), Var("groupby", P("name", "t"), P("columns", "Department"), P("aggregates", "X=sum(Employee)"))));
    }

    [Fact]
    public async Task Add_column_calculates_a_formula_for_every_row()
    {
        var context = await Run(
            Table("items", """{"columns": ["Name", "Price", "Qty"], "rows": [["Pen", 2.5, 4], ["Book", 12, 1]]}"""),
            Cmd("set", P("name", "row"), P("value", "mine")),
            WithFormula(Var("addcolumn", P("name", "items"), P("column", "Total"), P("value", "=$row.Price$ * $row.Qty$"))),
            Var("addcolumn", P("name", "items"), P("column", "Label"), P("value", "$row.Name$ x$row.Qty$")),
            Var("addcolumn", P("name", "items"), P("column", "Paid"), P("value", "0")),
            Var("addcolumn", P("name", "items"), P("column", "Note")));

        var items = TableOf(context, "items");
        Assert.Equal(["Name", "Price", "Qty", "Total", "Label", "Paid", "Note"], items.Columns);
        Assert.Equal(10m, CellOf(items, 0, "Total"));
        Assert.Equal(12m, CellOf(items, 1, "Total"));
        Assert.Equal("Book x1", CellOf(items, 1, "Label"));
        Assert.Equal(0m, CellOf(items, 0, "Paid"));
        Assert.Null(CellOf(items, 0, "Note"));
        // The task's own $row$ is back.
        Assert.Equal("mine", context.GetVariable("row"));
    }

    [Fact]
    public async Task Add_column_problems_name_the_row()
    {
        var items = Table("items", """{"columns": ["Name", "Price"], "rows": [["Pen", 2], ["Free", 0]]}""");
        Assert.Contains("Column 'Ratio', row 1", await Fails(items, WithFormula(Var("addcolumn", P("name", "items"), P("column", "Ratio"), P("value", "=10 / $row.Price$")))));
        Assert.Contains("already has a column 'Price'", await Fails(items, Var("addcolumn", P("name", "items"), P("column", "price"), P("value", "1"))));

        var context = await Run(Table("empty", """{"columns": ["A"]}"""), WithFormula(Var("addcolumn", P("name", "empty"), P("column", "B"), P("value", "=$row.A$ * 2"))));
        Assert.Equal(["A", "B"], TableOf(context, "empty").Columns);
    }

    [Fact]
    public async Task Lookup_finds_the_first_match_or_gives_the_default()
    {
        var context = await Run(
            Table("customers", Customers),
            Var("lookup", P("name", "customers"), P("column", "Id"), P("value", "2"), P("return", "city"), P("output", "city")),
            Var("lookup", P("name", "customers"), P("column", "name"), P("value", "AYŞE"), P("output", "row")),
            Var("lookup", P("name", "customers"), P("column", "Id"), P("value", "7"), P("return", "City"), P("default", "unknown"), P("output", "missing")),
            Var("lookup", P("name", "customers"), P("column", "Id"), P("value", "7"), P("return", "City"), P("output", "empty")));

        Assert.Equal("İzmir", context.GetVariable("city"));
        Assert.Equal(3m, ((IDictionary<string, object?>)context.GetVariable("row")!)["id"]);
        Assert.Equal("unknown", context.GetVariable("missing"));
        Assert.Null(context.GetVariable("empty"));
        Assert.Contains("has no column 'Country'", await Fails(Table("t", Customers), Var("lookup", P("name", "t"), P("column", "Id"), P("value", "1"), P("return", "Country"), P("output", "x"))));
    }

    [Fact]
    public async Task Aggregate_gives_one_number_from_a_column()
    {
        var context = await Run(
            Table("sales", Sales),
            Var("aggregate", P("name", "sales"), P("function", "sum"), P("column", "Amount"), P("output", "sum")),
            Var("aggregate", P("name", "sales"), P("function", "avg"), P("column", "Amount"), P("output", "avg")),
            Var("aggregate", P("name", "sales"), P("function", "min"), P("column", "Amount"), P("output", "min")),
            Var("aggregate", P("name", "sales"), P("function", "max"), P("column", "Amount"), P("output", "max")),
            Var("aggregate", P("name", "sales"), P("function", "count"), P("column", "Amount"), P("output", "filled")),
            Var("aggregate", P("name", "sales"), P("function", "count"), P("output", "rows")),
            Table("empty", """{"columns": ["Amount"]}"""),
            Var("aggregate", P("name", "empty"), P("function", "sum"), P("column", "Amount"), P("output", "emptySum")),
            Var("aggregate", P("name", "empty"), P("function", "avg"), P("column", "Amount"), P("output", "emptyAvg")));

        Assert.Equal(175.5m, context.GetVariable("sum"));
        Assert.Equal(58.5m, context.GetVariable("avg"));
        Assert.Equal(25.5m, context.GetVariable("min"));
        Assert.Equal(100m, context.GetVariable("max"));
        Assert.Equal(3m, context.GetVariable("filled"));
        Assert.Equal(4m, context.GetVariable("rows"));
        Assert.Equal(0m, context.GetVariable("emptySum"));
        Assert.Null(context.GetVariable("emptyAvg"));
        Assert.Contains("has no column 'Total'", await Fails(Table("t", Sales), Var("aggregate", P("name", "t"), P("function", "sum"), P("column", "Total"), P("output", "x"))));
        Assert.Contains("sum needs --column", await Fails(Table("t", Sales), Var("aggregate", P("name", "t"), P("function", "sum"), P("output", "x"))));
    }

    [Fact]
    public void Keys_compare_numbers_by_value_and_text_ignoring_case()
    {
        Assert.Equal(DataTableOperations.Key(1m), DataTableOperations.Key("1.0"));
        Assert.Equal(DataTableOperations.Key("abc "), DataTableOperations.Key("ABC"));
        Assert.NotEqual(DataTableOperations.Key("007"), DataTableOperations.Key(7m));
        Assert.Null(DataTableOperations.Key("  "));
    }
}
