using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Tests;

public class ValueConverterTests
{
    [Fact]
    public void Text_forms_are_culture_independent()
    {
        Assert.Equal(string.Empty, ValueConverter.ToText(null));
        Assert.Equal("true", ValueConverter.ToText(true));
        Assert.Equal("1.5", ValueConverter.ToText(1.5m));
        Assert.Equal("2.25", ValueConverter.ToText(2.25d));
        Assert.Equal("7", ValueConverter.ToText(7));
        Assert.Equal("8", ValueConverter.ToText(8L));
        Assert.Equal("2026-01-02 03:04:05", ValueConverter.ToText(new DateTime(2026, 1, 2, 3, 4, 5)));
        Assert.Equal("[\"a\",1]", ValueConverter.ToText(new List<object?> { "a", 1 }));
        Assert.Equal("{\"k\":\"v\"}", ValueConverter.ToText(new Dictionary<string, object?> { ["k"] = "v" }));
        Assert.Equal("c", ValueConverter.ToText('c'));
    }

    [Theory]
    [InlineData("42", true, 42)]
    [InlineData(" 3.5 ", true, 3.5)]
    [InlineData("1e3", true, 1000)]
    [InlineData("abc", false, 0)]
    [InlineData("", false, 0)]
    public void Parses_numbers_from_text(string text, bool ok, double expected)
    {
        Assert.Equal(ok, ValueConverter.TryToNumber(text, out var number));
        if (ok) Assert.Equal((decimal)expected, number);
    }

    [Fact]
    public void Numbers_from_other_types()
    {
        Assert.True(ValueConverter.TryToNumber(3, out var fromInt));
        Assert.Equal(3m, fromInt);
        Assert.True(ValueConverter.TryToNumber(2.5d, out var fromDouble));
        Assert.Equal(2.5m, fromDouble);
        Assert.False(ValueConverter.TryToNumber(true, out _)); // booleans are not numbers
        var error = Assert.Throws<DslRuntimeException>(() => ValueConverter.ToNumber("x", "--count"));
        Assert.Equal("Expected a number for --count, got 'x'", error.Message);
    }

    [Fact]
    public void Booleans_and_dates()
    {
        Assert.True(ValueConverter.ToBoolean(" TRUE "));
        Assert.False(ValueConverter.ToBoolean("false"));
        Assert.Throws<DslRuntimeException>(() => ValueConverter.ToBoolean("yes"));

        Assert.Equal(new DateTime(2026, 5, 1), ValueConverter.ToDateTime("2026-05-01"));
        Assert.Equal(new DateTime(2026, 5, 1), ValueConverter.ToDateTime("01/05/2026", "dd/MM/yyyy"));
        Assert.True((DateTime.Now - ValueConverter.ToDateTime("now")).Duration() < TimeSpan.FromMinutes(1));
        var error = Assert.Throws<DslRuntimeException>(() => ValueConverter.ToDateTime("2026-13-45", what: "--due"));
        Assert.Contains("--due", error.Message);
    }

    [Fact]
    public void Truthiness_of_bare_operands()
    {
        Assert.False(ValueConverter.IsTruthy(null));
        Assert.False(ValueConverter.IsTruthy(0m));
        Assert.True(ValueConverter.IsTruthy(2m));
        Assert.False(ValueConverter.IsTruthy(""));
        Assert.False(ValueConverter.IsTruthy("0"));
        Assert.False(ValueConverter.IsTruthy("False"));
        Assert.True(ValueConverter.IsTruthy("x"));
        Assert.False(ValueConverter.IsTruthy(new List<object?>()));
        Assert.True(ValueConverter.IsTruthy(new List<object?> { 1 }));
        Assert.True(ValueConverter.IsTruthy(new DateTime(2026, 1, 1)));
    }

    [Fact]
    public void Converts_to_declared_types()
    {
        Assert.Equal("5", ValueConverter.ToType(5m, "string"));
        Assert.Equal(0m, ValueConverter.ToType(null, "number"));
        Assert.Equal(12m, ValueConverter.ToType("12", "Number"));
        Assert.Equal(false, ValueConverter.ToType("", "boolean"));
        Assert.Equal(true, ValueConverter.ToType("true", "boolean"));
        Assert.Equal(new DateTime(2026, 2, 3), ValueConverter.ToType("2026-02-03", "datetime"));
        Assert.IsType<DateTime>(ValueConverter.ToType(null, "datetime"));
        Assert.Equal(new List<object?>(), ValueConverter.ToType(null, "list"));
        Assert.Equal(new List<object?>(), ValueConverter.ToType("", "list"));
        Assert.Equal(new List<object?> { "one" }, ValueConverter.ToType("one", "list"));
        Assert.Equal(new List<object?> { 1, 2 }, ValueConverter.ToType(new List<object?> { 1, 2 }, "list"));

        var record = (Dictionary<string, object?>)ValueConverter.ToType(new Dictionary<string, object?> { ["Name"] = "x" }, "record")!;
        Assert.Equal("x", record["name"]); // copies become case-insensitive
        Assert.Empty((Dictionary<string, object?>)ValueConverter.ToType("not a record", "dictionary")!);
        Assert.Equal("raw", ValueConverter.ToType("raw", "window"));
    }
}
