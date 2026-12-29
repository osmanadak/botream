using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary><c>javascript</c>: inputs in, the returned value out, sandbox limits and clear errors.</summary>
public sealed class JavaScriptCommandsTests
{
    private static Task<(ExecutionResult Result, Context.TaskExecutionContext Context, CollectingSink Log)> Run(params CommandNode[] commands) =>
        RunAsync(commands, engine: CreateEngine(new JavaScriptExecutor()));

    private static CommandNode Js(string code, params (string, string)[] extra) =>
        Cmd("javascript", [P("code", code), .. extra]);

    [Fact]
    public async Task Inputs_keep_their_types_and_the_returned_value_comes_back()
    {
        var (result, context, log) = await Run(
            Cmd("set", P("name", "price"), P("type", "number"), P("value", "100")),
            Cmd("set", P("name", "names"), P("type", "list")),
            Cmd("variable", P("action", "add"), P("name", "names"), P("value", "ayşe")),
            Cmd("variable", P("action", "add"), P("name", "names"), P("value", "ali")),
            Cmd("variable", P("action", "add"), P("name", "names"), P("value", "zeynep")),
            Cmd("set", P("name", "order"), P("type", "record")),
            Cmd("variable", P("action", "addkey"), P("name", "order"), P("key", "Customer"), P("value", "Acme $price$")),
            Js("""
               const gross = price * (1 + rate);
               // `$` belongs to JavaScript here: template literals are not task variables.
               const label = `${order.Customer} → ${gross.toFixed(2)}`;
               return { gross, label, upper: names.map(n => n.toLocaleUpperCase('tr-TR')).sort(), when: new Date(2026, 0, 31) };
               """,
                P("inputs", "$price$, rate=0.18, $names$, $order$"), P("output", "result")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        var output = (Dictionary<string, object?>)context.GetVariable("result")!;
        Assert.Equal(118m, output["gross"]);
        Assert.Equal("Acme 100 → 118.00", output["label"]);
        Assert.Equal(["ALİ", "AYŞE", "ZEYNEP"], (List<object?>)output["upper"]!);
        Assert.Equal(new DateTime(2026, 1, 31), output["when"]);
    }

    [Fact]
    public async Task Plain_values_and_nothing_can_be_returned()
    {
        var (result, context, log) = await Run(
            Js("return [1, 2, 3].reduce((a, b) => a + b, 0) / 4;", P("output", "avg")),
            Js("return 'a-b-c'.split('-');", P("output", "parts")),
            Js("console.log('total', { n: 2 }); console.warn('careful');", P("output", "nothing")));

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.Equal(1.5m, context.GetVariable("avg"));
        Assert.Equal(["a", "b", "c"], (List<object?>)context.GetVariable("parts")!);
        Assert.Null(context.GetVariable("nothing"));
        Assert.Contains(log.Messages(), message => message.Contains("[javascript] total {\"n\":2}"));
        Assert.Contains(log.Messages(), message => message.Contains("[javascript] careful"));
    }

    [Theory]
    [InlineData("throw new Error('no customer');", "JavaScript error on line 1: no customer")]
    [InlineData("const a = 1;\nreturn missing + a;", "JavaScript error on line 2: missing is not defined")]
    [InlineData("while (true) {}", "did not finish within 0.5s")]
    [InlineData("function f() { return f(); } return f();", "more than 1000 levels deep")]
    [InlineData("return ;;; ]", "Unexpected token")]
    public async Task Errors_and_runaway_scripts_stop_with_a_clear_message(string code, string expected)
    {
        var (result, _, _) = await Run(Js(code, P("timeout", "0.5")));
        Assert.Contains(expected, result.Error!.Message);
    }

    [Theory]
    [InlineData("1abc=$x$", "'1abc' cannot be used")]
    [InlineData("console=1", "'console' cannot be used")]
    [InlineData("$order.Total$", "must look like name=value")]
    public async Task Invalid_inputs_are_rejected(string inputs, string expected)
    {
        var (result, _, _) = await Run(Js("return 1;", P("inputs", inputs)));
        Assert.Contains(expected, result.Error!.Message);
    }

    [Fact]
    public async Task The_sandbox_has_no_access_to_dotnet_or_files()
    {
        var (result, context, _) = await Run(
            Js("return [typeof System, typeof require, typeof importNamespace, typeof fetch].join(',');", P("output", "types")));
        Assert.Null(result.Error);
        Assert.Equal("undefined,undefined,undefined,undefined", context.GetVariable("types"));
    }
}
