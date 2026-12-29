using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public class ConditionAndVariableTests
{
    private static TaskExecutionContext NewContext()
    {
        var context = new TaskExecutionContext(new CollectingSink());
        context.SetVariable("status", "active");
        context.SetVariable("count", 7m);
        context.SetVariable("flag", true);
        context.SetVariable("empty", null);
        context.SetVariable("name", "Invoice-2026");
        return context;
    }

    [Theory]
    [InlineData("$status$=\"active\"", true)]
    [InlineData("$status$=active", true)]
    [InlineData("$status$ != \"active\"", false)]
    [InlineData("$count$ > 5 and $count$ < 10", true)]
    [InlineData("$count$ >= 8 or $flag$", true)]
    [InlineData("!$flag$", false)]
    [InlineData("$empty$ = null", true)]
    [InlineData("$empty$ != null and $empty.Missing$ = 1", false)] // short-circuit: right side never runs
    [InlineData("$name$ startswith \"Invoice\"", true)]
    [InlineData("$name$ contains 2026", true)]
    [InlineData("$name$ matches \"^Invoice-\\d{4}$\"", true)]
    [InlineData("($count$ > 100 or $status$ = active) and !($flag$ = false)", true)]
    [InlineData("10 > 9", true)]
    [InlineData("\"10\" > \"9\"", true)] // numeric strings compare as numbers
    // As the editor's condition builder writes them (packages/shared/src/dsl/conditions.ts)
    [InlineData("$empty$ = \"\"", true)] // is empty
    [InlineData("$status$ = \"\"", false)]
    [InlineData("$status$ != \"\"", true)] // is not empty
    [InlineData("!($name$ contains \"x\")", true)] // does not contain
    [InlineData("$count$ > 5 and ($status$ = \"x\" or ($name$ startswith \"Invoice\" and $flag$))", true)]
    [InlineData("($count$ > 5 and $status$ = \"x\") or !$flag$", false)]
    public void Expressions(string expression, bool expected)
    {
        Assert.Equal(expected, ConditionEvaluator.EvaluateExpression(expression, NewContext()));
    }

    [Theory]
    [InlineData("$count$ >")]
    [InlineData("($count$ > 1")]
    [InlineData("$nope$ = 1")]
    public void Invalid_expressions_throw(string expression)
    {
        Assert.Throws<DslRuntimeException>(() => ConditionEvaluator.EvaluateExpression(expression, NewContext()));
    }

    [Fact]
    public async Task Typed_conditions()
    {
        var evaluator = new ConditionEvaluator();
        var context = NewContext();
        var folder = Directory.CreateTempSubdirectory().FullName;
        File.WriteAllText(Path.Combine(folder, "report.xlsx"), "");

        async Task<bool> Eval(params (string, string)[] p) =>
            await evaluator.EvaluateAsync(p.ToDictionary(x => x.Item1, x => x.Item2), context, CancellationToken.None);

        Assert.True(await Eval(("type", "string"), ("left", "$status$"), ("operator", "equals"), ("right", "ACTIVE"), ("ignorecase", "true")));
        Assert.True(await Eval(("type", "string"), ("left", "$empty$"), ("operator", "isempty")));
        Assert.True(await Eval(("type", "number"), ("left", "$count$"), ("operator", ">="), ("right", "7")));
        Assert.True(await Eval(("type", "boolean"), ("value", "$flag$")));
        Assert.True(await Eval(("type", "boolean"), ("value", "false"), ("is", "false")));
        Assert.True(await Eval(("type", "fileexists"), ("path", Path.Combine(folder, "*.xlsx"))));
        Assert.True(await Eval(("type", "filenotexists"), ("path", Path.Combine(folder, "*.csv"))));
        Assert.True(await Eval(("type", "folderexists"), ("path", folder)));
        Assert.True(await Eval(("type", "foldernotexists"), ("path", Path.Combine(folder, "missing"))));
        await Assert.ThrowsAsync<CommandNotSupportedException>(() => Eval(("type", "windowexists"), ("window", "$status$")));
        Directory.Delete(folder, true);
    }

    [Fact]
    public async Task Variable_operations()
    {
        var (result, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "s"), P("type", "string"), P("value", "  Hello World  ")),
            Cmd("variable", P("action", "trim"), P("name", "s")),
            Cmd("variable", P("action", "uppercase"), P("name", "s"), P("output", "upper")),
            Cmd("variable", P("action", "substring"), P("name", "s"), P("start", "6"), P("output", "word")),
            Cmd("variable", P("action", "split"), P("name", "s"), P("separator", " "), P("output", "parts")),
            Cmd("variable", P("action", "padleft"), P("name", "word"), P("totalwidth", "7"), P("paddingchar", "*"), P("output", "padded")),
            Cmd("variable", P("action", "regexreplace"), P("name", "s"), P("pattern", "[aeiou]"), P("replacement", ""), P("output", "noVowels")),
            Cmd("variable", P("action", "format"), P("name", "word"), P("format", "{0}-{1}"), P("args", "42"), P("output", "formatted")),
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "10")),
            Cmd("variable", P("action", "divide"), P("name", "n"), P("value", "4"), P("output", "q")),
            Cmd("variable", P("action", "round"), P("name", "q"), P("decimals", "1")),
            Cmd("variable", P("action", "getat"), P("name", "parts"), P("index", "1"), P("output", "second")),
            Cmd("variable", P("action", "sort"), P("name", "parts"), P("output", "sorted")),
            Cmd("set", P("name", "d"), P("type", "dictionary")),
            Cmd("variable", P("action", "addkey"), P("name", "d"), P("key", "k"), P("value", "v")),
            Cmd("variable", P("action", "containskey"), P("name", "d"), P("key", "K"), P("output", "hasKey")),
            Cmd("variable", P("action", "parse"), P("value", "2026-01-31"), P("format", "yyyy-MM-dd"), P("output", "date")),
            Cmd("variable", P("action", "addmonths"), P("name", "date"), P("value", "1"), P("output", "next")),
            Cmd("variable", P("action", "getpart"), P("name", "next"), P("part", "day"), P("output", "day")),
            Cmd("set", P("name", "b"), P("type", "boolean"), P("value", "false")),
            Cmd("variable", P("action", "toggle"), P("name", "b")),
        ]);

        Assert.Null(result.Error);
        Assert.Equal("Hello World", context.GetVariable("s"));
        Assert.Equal("HELLO WORLD", context.GetVariable("upper"));
        Assert.Equal("World", context.GetVariable("word"));
        Assert.Equal(new List<object?> { "Hello", "World" }, context.GetVariable("parts"));
        Assert.Equal("**World", context.GetVariable("padded"));
        Assert.Equal("Hll Wrld", context.GetVariable("noVowels"));
        Assert.Equal("World-42", context.GetVariable("formatted"));
        Assert.Equal(2.5m, context.GetVariable("q"));
        Assert.Equal("World", context.GetVariable("second"));
        Assert.Equal(true, context.GetVariable("hasKey"));
        Assert.Equal(28m, context.GetVariable("day")); // 2026-01-31 + 1 month = Feb 28
        Assert.Equal(true, context.GetVariable("b"));
    }
}
