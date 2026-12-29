using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>Typed literals (list, dictionary, data table), data table actions, conversions and the $name$ syntax.</summary>
public class VariableTypesTests
{
    private static async Task<TaskExecutionContext> Run(params CommandNode[] commands)
    {
        var (result, context, _) = await RunAsync(commands);
        Assert.Null(result.Error);
        return context;
    }

    private static async Task<string> Fails(params CommandNode[] commands)
    {
        var (result, _, _) = await RunAsync(commands);
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        return result.Error!.Message;
    }

    private static CommandNode Var(string action, params (string, string)[] parameters) =>
        Cmd("variable", [P("action", action), .. parameters]);

    private const string People = """{"columns": ["Name", "Age"], "rows": [["Ali", 30], ["Veli", 25], ["Ayşe", 41]]}""";

    [Fact]
    public async Task Collection_literals_become_typed_values()
    {
        var context = await Run(
            Cmd("set", P("name", "l"), P("type", "list"), P("value", """["a", 2, true]""")),
            Cmd("set", P("name", "d"), P("type", "dictionary"), P("value", """{"name": "Ali", "age": 30}""")),
            Cmd("set", P("name", "empty"), P("type", "datatable"), P("value", """{"columns": ["A", "B"]}""")),
            Cmd("set", P("name", "t"), P("type", "datatable"), P("value", People)),
            Cmd("set", P("name", "first"), P("value", "$t[0].Name$")),
            Cmd("set", P("name", "age"), P("value", "$d.age$")));

        Assert.Equal(new List<object?> { "a", 2m, true }, context.GetVariable("l"));
        Assert.Equal("Ali", ((IDictionary<string, object?>)context.GetVariable("d")!)["name"]);
        var empty = Assert.IsType<DataTableValue>(context.GetVariable("empty"));
        Assert.Equal(["A", "B"], empty.Columns);
        Assert.Empty(empty);
        Assert.Equal(3, Assert.IsType<DataTableValue>(context.GetVariable("t")).Count);
        Assert.Equal("Ali", context.GetVariable("first"));
        Assert.Equal(30m, context.GetVariable("age"));
    }

    [Fact]
    public async Task Data_table_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "t"), P("type", "datatable"), P("value", People)),
            Var("addrow", P("name", "t"), P("value", """{"Name": "Can", "Age": 19, "City": "İzmir"}""")),
            Var("rowcount", P("name", "t"), P("output", "rows")),
            Var("columncount", P("name", "t"), P("output", "cols")),
            Var("columns", P("name", "t"), P("output", "names")),
            Var("getrow", P("name", "t"), P("index", "1"), P("output", "row")),
            Var("getcell", P("name", "t"), P("index", "3"), P("column", "city"), P("output", "city")),
            Var("getcolumn", P("name", "t"), P("column", "Name"), P("output", "allNames")),
            Var("filter", P("name", "t"), P("column", "Age"), P("operator", ">="), P("value", "30"), P("output", "older")),
            Var("sort", P("name", "t"), P("column", "Age"), P("ascending", "false"), P("output", "byAge")),
            Var("setcell", P("name", "t"), P("index", "0"), P("column", "Age"), P("value", "31")),
            Var("removecolumn", P("name", "t"), P("column", "City"), P("output", "noCity")),
            Var("removerow", P("name", "t"), P("index", "0"), P("output", "withoutAli")));

        Assert.Equal(4m, context.GetVariable("rows"));
        Assert.Equal(3m, context.GetVariable("cols"));
        Assert.Equal(new List<object?> { "Name", "Age", "City" }, context.GetVariable("names"));
        Assert.Equal("Veli", ((IDictionary<string, object?>)context.GetVariable("row")!)["Name"]);
        Assert.Equal("İzmir", context.GetVariable("city"));
        Assert.Equal(new List<object?> { "Ali", "Veli", "Ayşe", "Can" }, context.GetVariable("allNames"));
        Assert.Equal(2, Assert.IsType<DataTableValue>(context.GetVariable("older")).Count);
        Assert.Equal("Ayşe", ((IDictionary<string, object?>)Assert.IsType<DataTableValue>(context.GetVariable("byAge"))[0]!)["Name"]);
        Assert.Equal("31", ((IDictionary<string, object?>)((DataTableValue)context.GetVariable("t")!)[0]!)["Age"]);
        Assert.Equal(["Name", "Age"], Assert.IsType<DataTableValue>(context.GetVariable("noCity")).Columns);
        Assert.Equal(3, Assert.IsType<DataTableValue>(context.GetVariable("withoutAli")).Count);
    }

    [Fact]
    public async Task Data_table_errors_name_the_problem()
    {
        var table = Cmd("set", P("name", "t"), P("type", "datatable"), P("value", People));
        Assert.Contains("has no column 'Email'", await Fails(table, Var("getcolumn", P("name", "t"), P("column", "Email"))));
        Assert.Contains("already has a column 'Name'", await Fails(table, Var("addcolumn", P("name", "t"), P("column", "name"))));
        Assert.Contains("must be unique", await Fails(Cmd("set", P("name", "x"), P("type", "datatable"), P("value", """{"columns": ["A", "a"]}"""))));
        Assert.Contains("Invalid JSON", await Fails(Cmd("set", P("name", "x"), P("type", "list"), P("value", "[1, 2"))));
    }

    [Fact]
    public async Task Conversions_and_more_text_and_number_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "s"), P("type", "string"), P("value", "42.7")),
            Var("tonumber", P("name", "s"), P("output", "n")),
            Var("floor", P("name", "n"), P("output", "down")),
            Var("ceiling", P("name", "n"), P("output", "up")),
            Var("truncate", P("name", "n"), P("output", "whole")),
            Var("power", P("name", "down"), P("value", "2"), P("output", "squared")),
            Var("sqrt", P("name", "squared"), P("output", "root")),
            Var("isnumber", P("name", "s"), P("output", "numeric")),
            Cmd("set", P("name", "flag"), P("type", "string"), P("value", "TRUE")),
            Var("toboolean", P("name", "flag"), P("output", "b")),
            Cmd("set", P("name", "date"), P("type", "string"), P("value", "30.09.2026")),
            Var("todatetime", P("name", "date"), P("format", "dd.MM.yyyy"), P("output", "d")),
            Cmd("set", P("name", "t"), P("type", "string"), P("value", "hello world, hello")),
            Var("titlecase", P("name", "t"), P("output", "title")),
            Var("indexof", P("name", "t"), P("value", "world"), P("output", "at")),
            Var("lastindexof", P("name", "t"), P("value", "hello"), P("output", "last")),
            Var("reverse", P("name", "t"), P("output", "backwards")),
            Var("repeat", P("name", "flag"), P("count", "2"), P("output", "twice")),
            Var("isempty", P("name", "t"), P("output", "blank")));

        Assert.Equal(42.7m, context.GetVariable("n"));
        Assert.Equal(42m, context.GetVariable("down"));
        Assert.Equal(43m, context.GetVariable("up"));
        Assert.Equal(42m, context.GetVariable("whole"));
        Assert.Equal(1764m, context.GetVariable("squared"));
        Assert.Equal(42m, context.GetVariable("root"));
        Assert.Equal(true, context.GetVariable("numeric"));
        Assert.Equal(true, context.GetVariable("b"));
        Assert.Equal(new DateTime(2026, 9, 30), context.GetVariable("d"));
        Assert.Equal("Hello World, Hello", context.GetVariable("title"));
        Assert.Equal(6m, context.GetVariable("at"));
        Assert.Equal(13m, context.GetVariable("last"));
        Assert.Equal("olleh ,dlrow olleh", context.GetVariable("backwards"));
        Assert.Equal("TRUETRUE", context.GetVariable("twice"));
        Assert.Equal(false, context.GetVariable("blank"));
        Assert.Contains("Expected a number for $t$", await Fails(Cmd("set", P("name", "t"), P("type", "string"), P("value", "abc")), Var("tonumber", P("name", "t"))));
    }

    [Fact]
    public async Task Only_enclosed_references_are_variables()
    {
        var context = await Run(
            Cmd("set", P("name", "price"), P("type", "number"), P("value", "5")),
            Cmd("set", P("name", "text"), P("value", "US$ $price$ and $price, $5")),
            Block("if", [P("condition", "$price$ > 4 and $price$=5")], [Cmd("set", P("name", "ok"), P("value", "yes"))]));

        Assert.Equal("US$ 5 and $price, $5", context.GetVariable("text"));
        Assert.Equal("yes", context.GetVariable("ok"));
    }

    [Fact]
    public async Task Throw_raises_an_error_that_catch_handles_and_can_pass_on()
    {
        var context = await Run(
            Cmd("set", P("name", "no"), P("type", "number"), P("value", "17")),
            Block("try", [], [
                Block("try", [], [Cmd("throw", P("message", "Invoice $no$ has no total"))],
                    Clause("catch", [P("error", "first")], Cmd("set", P("name", "inner"), P("value", "$first.Message$")), Cmd("throw")),
                    Clause("finally", [], Cmd("set", P("name", "cleaned"), P("value", "yes")))),
            ], Clause("catch", [P("error", "err")], Cmd("set", P("name", "outer"), P("value", "$err.Message$")), Cmd("set", P("name", "type"), P("value", "$err.CommandType$")))),
            Cmd("set", P("name", "d"), P("type", "dictionary"), P("value", """{"a": 1, "b": 2}""")),
            Cmd("set", P("name", "keys"), P("value", "$d.Count$")));

        Assert.Equal("Invoice 17 has no total", context.GetVariable("inner"));
        Assert.Equal("Invoice 17 has no total", context.GetVariable("outer"));
        Assert.Equal("throw", context.GetVariable("type"));
        Assert.Equal("yes", context.GetVariable("cleaned"));
        Assert.Equal(2m, context.GetVariable("keys"));

        // Not caught: the task fails with the message.
        Assert.Equal("Order is empty", await Fails(Cmd("throw", P("message", "Order is empty"))));
    }

    [Fact]
    public void Open_references_from_older_servers_are_upgraded()
    {
        var commands = new List<CommandNode>
        {
            Cmd("log", P("message", "Total $order.Total for $items[0], kept $done$")),
            Cmd("javascript", P("code", "return $x;"), P("inputs", "$x")),
        };
        VariableSyntax.UpgradeTree(commands);
        Assert.Equal("Total $order.Total$ for $items[0]$, kept $done$", commands[0].Params["message"]);
        Assert.Equal("return $x;", commands[1].Params["code"]);
        Assert.Equal("$x$", commands[1].Params["inputs"]);
    }
}
