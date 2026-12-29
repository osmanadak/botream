using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>Every <c>variable --action</c> family, including the error messages users see.</summary>
public class VariableExecutorTests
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

    [Fact]
    public async Task Text_between_markers_encodings_and_hashes()
    {
        var context = await Run(
            Cmd("set", P("name", "s"), P("type", "string"), P("value", "Sipariş No: [A-42] Tutar: 12,50 TL")),
            Var("between", P("name", "s"), P("start", "["), P("end", "]"), P("output", "order")),
            Var("between", P("name", "s"), P("start", "Tutar: "), P("end", ""), P("output", "tail")),
            Var("between", P("name", "s"), P("start", "<"), P("end", ">"), P("output", "none")),
            Var("base64encode", P("name", "s"), P("output", "encoded")),
            Var("base64decode", P("name", "encoded"), P("output", "decoded")),
            Cmd("set", P("name", "q"), P("type", "string"), P("value", "çay & şeker/1")),
            Var("urlencode", P("name", "q"), P("output", "escaped")),
            Var("urldecode", P("name", "escaped"), P("output", "unescaped")),
            Cmd("set", P("name", "h"), P("type", "string"), P("value", "abc")),
            Var("hash", P("name", "h"), P("output", "sha256")),
            Var("hash", P("name", "h"), P("algorithm", "MD5"), P("output", "md5")));

        Assert.Equal("A-42", context.GetVariable("order"));
        Assert.Equal("12,50 TL", context.GetVariable("tail"));
        Assert.Equal(string.Empty, context.GetVariable("none"));
        Assert.Equal("Sipariş No: [A-42] Tutar: 12,50 TL", context.GetVariable("decoded"));
        Assert.Equal("%C3%A7ay%20%26%20%C5%9Feker%2F1", context.GetVariable("escaped"));
        Assert.Equal("çay & şeker/1", context.GetVariable("unescaped"));
        Assert.Equal("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", context.GetVariable("sha256"));
        Assert.Equal("900150983cd24fb0d6963f7d28e17f72", context.GetVariable("md5"));

        Assert.Contains("not valid Base64", await Fails(Cmd("set", P("name", "s"), P("value", "%%%")), Var("base64decode", P("name", "s"))));
        Assert.Contains("Unknown --algorithm 'crc'", await Fails(Cmd("set", P("name", "s"), P("value", "x")), Var("hash", P("name", "s"), P("algorithm", "crc"))));
    }

    [Fact]
    public async Task String_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "s"), P("type", "string"), P("value", "  Order-42  ")),
            Var("trimleft", P("name", "s"), P("output", "left")),
            Var("trimright", P("name", "s"), P("output", "right")),
            Var("trim", P("name", "s")),
            Var("lowercase", P("name", "s"), P("output", "lower")),
            Var("length", P("name", "s"), P("output", "len")),
            Var("startswith", P("name", "s"), P("value", "Order"), P("output", "starts")),
            Var("endswith", P("name", "s"), P("value", "7"), P("output", "ends")),
            Var("replace", P("name", "s"), P("old", "Order"), P("new", "Invoice"), P("output", "replaced")),
            Var("concat", P("name", "s"), P("value", "!"), P("output", "shout")),
            Var("padright", P("name", "s"), P("totalwidth", "10"), P("paddingchar", "."), P("output", "padded")),
            Var("regex", P("name", "s"), P("pattern", "\\d"), P("output", "digits")),
            Var("regexmatch", P("name", "s"), P("pattern", "^Order-\\d+$"), P("output", "isOrder")),
            Var("substring", P("name", "s"), P("start", "2"), P("length", "100"), P("output", "tail")),
            Var("remove", P("name", "s"), P("start", "5"), P("output", "removed")),
            Var("insert", P("name", "s"), P("index", "0"), P("value", "#"), P("output", "inserted")),
            Var("contains", P("name", "s"), P("value", "-4"), P("output", "hasDash")),
            Var("count", P("name", "s"), P("output", "chars")),
            Var("tostring", P("name", "len"), P("output", "lenText")),
            Var("clear", P("name", "s"), P("output", "cleared")));

        Assert.Equal("Order-42  ", context.GetVariable("left"));
        Assert.Equal("  Order-42", context.GetVariable("right"));
        Assert.Equal("order-42", context.GetVariable("lower"));
        Assert.Equal(8m, context.GetVariable("len"));
        Assert.Equal(true, context.GetVariable("starts"));
        Assert.Equal(false, context.GetVariable("ends"));
        Assert.Equal("Invoice-42", context.GetVariable("replaced"));
        Assert.Equal("Order-42!", context.GetVariable("shout"));
        Assert.Equal("Order-42..", context.GetVariable("padded"));
        Assert.Equal(new List<object?> { "4", "2" }, context.GetVariable("digits"));
        Assert.Equal(true, context.GetVariable("isOrder"));
        Assert.Equal("der-42", context.GetVariable("tail"));
        Assert.Equal("Order", context.GetVariable("removed"));
        Assert.Equal("#Order-42", context.GetVariable("inserted"));
        Assert.Equal(true, context.GetVariable("hasDash"));
        Assert.Equal(8m, context.GetVariable("chars"));
        Assert.Equal("8", context.GetVariable("lenText"));
        Assert.Equal(string.Empty, context.GetVariable("cleared"));
    }

    [Fact]
    public async Task Number_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "-7")),
            Var("abs", P("name", "n"), P("output", "abs")),
            Var("increment", P("name", "n"), P("output", "inc")),
            Var("increment", P("name", "n"), P("by", "10"), P("output", "inc10")),
            Var("decrement", P("name", "n"), P("output", "dec")),
            Var("add", P("name", "n"), P("value", "2"), P("output", "sum")),
            Var("subtract", P("name", "n"), P("value", "3"), P("output", "diff")),
            Var("multiply", P("name", "n"), P("value", "2"), P("output", "product")),
            Var("modulo", P("name", "abs"), P("value", "4"), P("output", "rest")),
            Var("min", P("name", "n"), P("value", "1"), P("output", "min")),
            Var("max", P("name", "n"), P("value", "1"), P("output", "max")),
            Cmd("set", P("name", "half"), P("type", "number"), P("value", "2.5")),
            Var("round", P("name", "half"), P("output", "rounded")),
            Var("random", P("min", "3"), P("max", "5"), P("output", "dice")),
            Var("assign", P("value", "$abs$"), P("output", "copy")));

        Assert.Equal(7m, context.GetVariable("abs"));
        Assert.Equal(-6m, context.GetVariable("inc"));
        Assert.Equal(3m, context.GetVariable("inc10"));
        Assert.Equal(-8m, context.GetVariable("dec"));
        Assert.Equal(-5m, context.GetVariable("sum"));
        Assert.Equal(-10m, context.GetVariable("diff"));
        Assert.Equal(-14m, context.GetVariable("product"));
        Assert.Equal(3m, context.GetVariable("rest"));
        Assert.Equal(-7m, context.GetVariable("min"));
        Assert.Equal(1m, context.GetVariable("max"));
        Assert.Equal(3m, context.GetVariable("rounded")); // midpoint rounds away from zero
        Assert.InRange((decimal)context.GetVariable("dice")!, 3m, 5m);
        Assert.Equal(7m, context.GetVariable("copy"));
    }

    [Fact]
    public async Task List_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "csv"), P("type", "string"), P("value", "pear,apple,fig")),
            Var("split", P("name", "csv"), P("separator", ","), P("output", "fruit")),
            Var("add", P("name", "fruit"), P("value", "kiwi"), P("output", "added")),
            Var("insert", P("name", "fruit"), P("index", "1"), P("value", "plum"), P("output", "withPlum")),
            Var("remove", P("name", "fruit"), P("value", "apple"), P("output", "noApple")),
            Var("removeat", P("name", "fruit"), P("index", "0"), P("output", "noFirst")),
            Var("indexof", P("name", "fruit"), P("value", "fig"), P("output", "figAt")),
            Var("indexof", P("name", "fruit"), P("value", "grape"), P("output", "grapeAt")),
            Var("contains", P("name", "fruit"), P("value", "pear"), P("output", "hasPear")),
            Var("reverse", P("name", "fruit"), P("output", "reversed")),
            Var("setat", P("name", "fruit"), P("index", "2"), P("value", "lime"), P("output", "replaced")),
            Var("count", P("name", "fruit"), P("output", "count")),
            Var("sort", P("name", "fruit"), P("output", "sorted")),
            Var("clear", P("name", "fruit"), P("output", "empty")));

        Assert.Equal(new List<object?> { "pear", "apple", "fig" }, context.GetVariable("fruit")); // never changed in place
        Assert.Equal(new List<object?> { "pear", "apple", "fig", "kiwi" }, context.GetVariable("added"));
        Assert.Equal(new List<object?> { "pear", "plum", "apple", "fig" }, context.GetVariable("withPlum"));
        Assert.Equal(new List<object?> { "pear", "fig" }, context.GetVariable("noApple"));
        Assert.Equal(new List<object?> { "apple", "fig" }, context.GetVariable("noFirst"));
        Assert.Equal(2m, context.GetVariable("figAt"));
        Assert.Equal(-1m, context.GetVariable("grapeAt"));
        Assert.Equal(true, context.GetVariable("hasPear"));
        Assert.Equal(new List<object?> { "fig", "apple", "pear" }, context.GetVariable("reversed"));
        Assert.Equal(new List<object?> { "pear", "apple", "lime" }, context.GetVariable("replaced"));
        Assert.Equal(3m, context.GetVariable("count"));
        Assert.Equal(new List<object?> { "apple", "fig", "pear" }, context.GetVariable("sorted"));
        Assert.Equal(new List<object?>(), context.GetVariable("empty"));
    }

    [Fact]
    public async Task Sorts_numbers_numerically()
    {
        var context = await Run(
            Cmd("set", P("name", "csv"), P("type", "string"), P("value", "10,9,100")),
            Var("split", P("name", "csv"), P("separator", ","), P("output", "numbers")),
            Var("sort", P("name", "numbers")));
        Assert.Equal(new List<object?> { "9", "10", "100" }, context.GetVariable("numbers"));
    }

    [Fact]
    public async Task Dictionary_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "d"), P("type", "dictionary")),
            Var("addkey", P("name", "d"), P("key", "Customer"), P("value", "ACME")),
            Var("addkey", P("name", "d"), P("key", "Total"), P("value", "99")),
            Var("getvalue", P("name", "d"), P("key", "customer"), P("output", "customer")),
            Var("keys", P("name", "d"), P("output", "keys")),
            Var("values", P("name", "d"), P("output", "values")),
            Var("contains", P("name", "d"), P("value", "Total"), P("output", "hasTotal")),
            Var("count", P("name", "d"), P("output", "size")),
            Var("removekey", P("name", "d"), P("key", "Total"), P("output", "smaller")),
            Var("clear", P("name", "d"), P("output", "cleared")));

        Assert.Equal("ACME", context.GetVariable("customer")); // keys ignore case
        Assert.Equal(new List<object?> { "Customer", "Total" }, context.GetVariable("keys"));
        Assert.Equal(new List<object?> { "ACME", "99" }, context.GetVariable("values"));
        Assert.Equal(true, context.GetVariable("hasTotal"));
        Assert.Equal(2m, context.GetVariable("size"));
        Assert.Equal(["Customer"], ((Dictionary<string, object?>)context.GetVariable("smaller")!).Keys);
        Assert.Empty((Dictionary<string, object?>)context.GetVariable("cleared")!);
    }

    [Fact]
    public async Task Date_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "d"), P("type", "datetime"), P("value", "2026-03-15 10:30:45")),
            Var("adddays", P("name", "d"), P("value", "1"), P("output", "tomorrow")),
            Var("addhours", P("name", "d"), P("value", "2"), P("output", "later")),
            Var("addminutes", P("name", "d"), P("value", "30"), P("output", "halfHour")),
            Var("addseconds", P("name", "d"), P("value", "15"), P("output", "sec")),
            Var("addyears", P("name", "d"), P("value", "-1"), P("output", "lastYear")),
            Var("datediff", P("name", "tomorrow"), P("value", "$d$"), P("output", "days")),
            Var("getpart", P("name", "d"), P("part", "year"), P("output", "year")),
            Var("getpart", P("name", "d"), P("part", "month"), P("output", "month")),
            Var("getpart", P("name", "d"), P("part", "hour"), P("output", "hour")),
            Var("getpart", P("name", "d"), P("part", "minute"), P("output", "minute")),
            Var("getpart", P("name", "d"), P("part", "second"), P("output", "second")),
            Var("getpart", P("name", "d"), P("part", "dayofweek"), P("output", "weekday")),
            Var("getpart", P("name", "d"), P("part", "dayofyear"), P("output", "dayOfYear")),
            Var("format", P("name", "d"), P("format", "dd.MM.yyyy"), P("output", "text")),
            Var("now", P("output", "now")));

        Assert.Equal(new DateTime(2026, 3, 16, 10, 30, 45), context.GetVariable("tomorrow"));
        Assert.Equal(new DateTime(2026, 3, 15, 12, 30, 45), context.GetVariable("later"));
        Assert.Equal(new DateTime(2026, 3, 15, 11, 0, 45), context.GetVariable("halfHour"));
        Assert.Equal(new DateTime(2026, 3, 15, 10, 31, 0), context.GetVariable("sec"));
        Assert.Equal(new DateTime(2025, 3, 15, 10, 30, 45), context.GetVariable("lastYear"));
        Assert.Equal(1m, context.GetVariable("days"));
        Assert.Equal(2026m, context.GetVariable("year"));
        Assert.Equal(3m, context.GetVariable("month"));
        Assert.Equal(10m, context.GetVariable("hour"));
        Assert.Equal(30m, context.GetVariable("minute"));
        Assert.Equal(45m, context.GetVariable("second"));
        Assert.Equal((decimal)(int)DayOfWeek.Sunday, context.GetVariable("weekday"));
        Assert.Equal(74m, context.GetVariable("dayOfYear"));
        Assert.Equal("15.03.2026", context.GetVariable("text"));
        Assert.IsType<DateTime>(context.GetVariable("now"));
    }

    /// <summary>Actions the typed commands added: list join, and number formats applied to the number itself.</summary>
    [Fact]
    public async Task Joins_lists_and_formats_numbers()
    {
        var context = await Run(
            Cmd("set", P("name", "items"), P("type", "list"), P("value", "[\"a\", 2, \"c\"]")),
            Var("join", P("name", "items"), P("output", "joined")),
            Var("join", P("name", "items"), P("separator", " | "), P("output", "piped")),
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "1234.5")),
            Var("format", P("name", "n"), P("format", "{0:N2}"), P("output", "money")),
            Var("format", P("name", "n"), P("format", "{0:00000}"), P("output", "padded")));
        Assert.Equal("a, 2, c", context.GetVariable("joined"));
        Assert.Equal("a | 2 | c", context.GetVariable("piped"));
        Assert.Equal("1,234.50", context.GetVariable("money"));
        Assert.Equal("01235", context.GetVariable("padded"));
    }

    [Fact]
    public async Task Boolean_actions()
    {
        var context = await Run(
            Cmd("set", P("name", "t"), P("type", "boolean"), P("value", "true")),
            Var("and", P("name", "t"), P("value", "false"), P("output", "and")),
            Var("or", P("name", "t"), P("value", "false"), P("output", "or")),
            Var("not", P("name", "t"), P("output", "not")));
        Assert.Equal(false, context.GetVariable("and"));
        Assert.Equal(true, context.GetVariable("or"));
        Assert.Equal(false, context.GetVariable("not"));
    }

    [Fact]
    public async Task Reports_clear_errors()
    {
        var number = Cmd("set", P("name", "n"), P("type", "number"), P("value", "5"));
        var text = Cmd("set", P("name", "s"), P("type", "string"), P("value", "abc"));
        var list = Cmd("set", P("name", "l"), P("type", "list"));

        Assert.Contains("Division by zero", await Fails(number, Var("divide", P("name", "n"), P("value", "0"))));
        Assert.Contains("Division by zero", await Fails(number, Var("modulo", P("name", "n"), P("value", "0"))));
        Assert.Contains("--start 9 is outside the text", await Fails(text, Var("substring", P("name", "s"), P("start", "9"))));
        Assert.Contains("--start -1 is outside the text", await Fails(text, Var("remove", P("name", "s"), P("start", "-1"))));
        Assert.Contains("--index 3 is out of range", await Fails(list, Var("getat", P("name", "l"), P("index", "3"))));
        Assert.Contains("--index 5 is out of range", await Fails(list, Var("insert", P("name", "l"), P("index", "5"), P("value", "x"))));
        Assert.Contains("--paddingchar must be a single character", await Fails(text, Var("padleft", P("name", "s"), P("totalwidth", "5"), P("paddingchar", "ab"))));
        Assert.Contains("$s$ is not a list", await Fails(text, Var("removeat", P("name", "s"), P("index", "0"))));
        Assert.Contains("$s$ is not a dictionary", await Fails(text, Var("keys", P("name", "s"))));
        Assert.Contains("Expected a number for $s$", await Fails(text, Var("increment", P("name", "s"))));
        Assert.Contains("Expected true or false for $s$", await Fails(text, Var("toggle", P("name", "s"))));
        Assert.Contains("Unknown date part 'week'", await Fails(Var("now", P("output", "d")), Var("getpart", P("name", "d"), P("part", "week"))));
        Assert.Contains("Unknown variable action 'explode'", await Fails(text, Var("explode", P("name", "s"))));
        Assert.Contains("A data table row must be a record", await Fails(list, Var("addrow", P("name", "l"), P("value", "5"))));
        Assert.Contains("Missing required parameter --name", await Fails(Var("trim", P("output", "x"))));

        var dictionary = Cmd("set", P("name", "d"), P("type", "dictionary"));
        Assert.Contains("Key 'missing' not found in $d$", await Fails(dictionary, Var("getvalue", P("name", "d"), P("key", "missing"))));
    }
}
