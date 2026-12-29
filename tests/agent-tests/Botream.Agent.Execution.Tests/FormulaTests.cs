using System.Globalization;
using System.Text.Json;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;
using Botream.Agent.Execution.Variables;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>
/// Formulas in values: the cases shared with the editor's TypeScript tests
/// (tests/shared-tests/fixtures/formula-cases.json) plus formulas in commands the engine runs.
/// </summary>
public class FormulaTests
{
    private static readonly Lazy<JsonElement[]> Cases = new(() =>
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "formula-cases.json");
        using var document = JsonDocument.Parse(File.ReadAllText(path));
        return document.RootElement.GetProperty("cases").EnumerateArray().Select(element => element.Clone()).ToArray();
    });

    public static IEnumerable<object[]> SharedCases() => Cases.Value.Select((element, index) => new object[] { index, element.GetProperty("formula").GetString()! });

    [Theory]
    [MemberData(nameof(SharedCases))]
    public void Shared_case(int index, string formula)
    {
        var testCase = Cases.Value[index];
        var context = new TaskExecutionContext(new CollectingSink());
        if (testCase.TryGetProperty("variables", out var variables))
        {
            foreach (var variable in variables.EnumerateObject()) context.SetVariable(variable.Name, FromJson(variable.Value));
        }

        var failure = testCase.TryGetProperty("error", out var error) ? error.GetString()
            : testCase.TryGetProperty("invalid", out var invalid) ? invalid.GetString()
            : null;
        if (failure is not null)
        {
            var exception = Assert.Throws<DslRuntimeException>(() => Formula.Evaluate(formula, context));
            Assert.StartsWith(formula + ": ", exception.Message);
            Assert.Contains(failure, exception.Message);
            // Syntax errors are found without calculating anything.
            if (testCase.TryGetProperty("invalid", out _)) Assert.NotNull(Formula.SyntaxError(formula));
            else Assert.Null(Formula.SyntaxError(formula));
            return;
        }

        var actual = Formula.Evaluate(formula, context);
        var expected = testCase.GetProperty("result");
        switch (expected.ValueKind)
        {
            case JsonValueKind.Null:
                Assert.Null(actual);
                break;
            case JsonValueKind.Number:
                Assert.Equal(expected.GetDecimal(), Assert.IsType<decimal>(actual));
                // Numbers print without trailing zeros, as in the editor.
                Assert.Equal(expected.GetRawText(), ValueConverter.ToText(actual));
                break;
            case JsonValueKind.String:
                Assert.Equal(expected.GetString(), Assert.IsType<string>(actual));
                break;
            case JsonValueKind.True:
            case JsonValueKind.False:
                Assert.Equal(expected.GetBoolean(), Assert.IsType<bool>(actual));
                break;
            default:
                Assert.Equal(expected.GetProperty("date").GetString(), ValueConverter.ToText(Assert.IsType<DateTime>(actual)));
                break;
        }
    }

    private static object? FromJson(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Null => null,
        JsonValueKind.Number => value.GetDecimal(),
        JsonValueKind.String => value.GetString(),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        JsonValueKind.Array => value.EnumerateArray().Select(FromJson).ToList(),
        _ when value.TryGetProperty("date", out var date) && value.EnumerateObject().Count() == 1 =>
            DateTime.ParseExact(date.GetString()!, ValueConverter.DateTimeFormat, CultureInfo.InvariantCulture),
        _ => Record(value),
    };

    private static Dictionary<string, object?> Record(JsonElement value)
    {
        var record = ValueConverter.NewRecord();
        foreach (var property in value.EnumerateObject()) record[property.Name] = FromJson(property.Value);
        return record;
    }

    private static IReadOnlyList<CommandNode> Commands(string json) => CommandTree.Parse(json);

    [Fact]
    public void The_server_list_of_formulas_binds_from_the_task_json()
    {
        var command = Commands("""[{"id":"a","type":"set","params":{"name":"x","value":"=1+1"},"formulas":["value"]}]""")[0];
        Assert.True(command.IsFormula("value"));
        Assert.False(command.IsFormula("name"));
        var older = Commands("""[{"id":"a","type":"set","params":{"name":"x","value":"=1+1"}}]""")[0];
        Assert.Null(older.Formulas);
        Assert.False(older.IsFormula("value"));
    }

    [Fact]
    public async Task Set_and_log_calculate_their_formulas()
    {
        var commands = Commands("""
            [
              {"id":"1","type":"set","params":{"name":"price","type":"number","value":"100"}},
              {"id":"2","type":"set","params":{"name":"total","type":"number","value":"=$price$ * 1.2"},"formulas":["value"]},
              {"id":"3","type":"log","params":{"message":"=\"Total: \" & format($total$, \"0.00\")"},"formulas":["message"]}
            ]
            """);
        var (result, context, log) = await RunAsync([.. commands]);
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(120m, context.GetVariable("total"));
        Assert.Contains("Total: 120.00", log.Messages());
    }

    [Fact]
    public async Task A_typed_condition_calculates_its_formula()
    {
        var commands = Commands("""
            [
              {"id":"1","type":"set","params":{"name":"a","type":"number","value":"5"}},
              {"id":"2","type":"if","params":{"type":"number","left":"=$a$ + 1","operator":">","right":"5"},"formulas":["left"],
               "body":[{"id":"3","type":"set","params":{"name":"hit","type":"boolean","value":"true"}}],
               "branches":[{"id":"4","type":"else","params":{},"body":[{"id":"5","type":"set","params":{"name":"hit","type":"boolean","value":"false"}}]}]}
            ]
            """);
        var (result, context, _) = await RunAsync([.. commands]);
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal(true, context.GetVariable("hit"));
    }

    [Fact]
    public async Task A_value_that_is_not_listed_as_a_formula_stays_text()
    {
        var commands = Commands("""
            [
              {"id":"1","type":"set","params":{"name":"banner","type":"string","value":"=== done ==="}},
              {"id":"2","type":"log","params":{"message":"=1+1"}}
            ]
            """);
        var (result, context, log) = await RunAsync([.. commands]);
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal("=== done ===", context.GetVariable("banner"));
        Assert.Contains("=1+1", log.Messages());
    }

    [Fact]
    public async Task A_calculation_error_names_the_formula()
    {
        var commands = Commands("""
            [
              {"id":"1","type":"set","params":{"name":"a","type":"number","value":"1"}},
              {"id":"2","type":"set","params":{"name":"b","type":"number","value":"=$a$ / 0"},"formulas":["value"]}
            ]
            """);
        var (result, _, _) = await RunAsync([.. commands]);
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains("=$a$ / 0: division by zero (position 6)", result.Error!.Message);
    }

    [Fact]
    public void Formula_numbers_and_their_text_use_the_invariant_culture_whatever_the_machine_culture()
    {
        var previous = CultureInfo.CurrentCulture;
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("tr-TR");
            var context = new TaskExecutionContext(new CollectingSink());
            Assert.Equal(2.5m, Formula.Evaluate("=1.25 * 2", context));
            Assert.Equal("2.5", Formula.Evaluate("=1.25 * 2 & \"\"", context));
        }
        finally
        {
            CultureInfo.CurrentCulture = previous;
        }
    }
}
