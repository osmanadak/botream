using System.Collections;
using System.Globalization;
using System.Text.Json;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Variables;

/// <summary>
/// Conversions between DSL values. Runtime values are: null, string, decimal, bool, DateTime,
/// <see cref="List{T}"/> of object (list), and <see cref="Dictionary{TKey,TValue}"/> (dictionary/record).
/// </summary>
public static class ValueConverter
{
    public const string DateTimeFormat = "yyyy-MM-dd HH:mm:ss";
    private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;

    public static Dictionary<string, object?> NewRecord() => new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Text form used for interpolation, logs and string operations.</summary>
    public static string ToText(object? value) => value switch
    {
        null => string.Empty,
        string text => text,
        bool flag => flag ? "true" : "false",
        decimal number => number.ToString(Invariant),
        double number => number.ToString(Invariant),
        int number => number.ToString(Invariant),
        long number => number.ToString(Invariant),
        DateTime date => date.ToString(DateTimeFormat, Invariant),
        IDictionary or IList => JsonSerializer.Serialize(value),
        _ => Convert.ToString(value, Invariant) ?? string.Empty,
    };

    public static bool TryToNumber(object? value, out decimal number)
    {
        switch (value)
        {
            case decimal d:
                number = d;
                return true;
            case int or long or double or float:
                number = Convert.ToDecimal(value, Invariant);
                return true;
            case bool:
                number = 0;
                return false;
            default:
                return decimal.TryParse(ToText(value).Trim(), NumberStyles.Float, Invariant, out number);
        }
    }

    public static decimal ToNumber(object? value, string what = "value") =>
        TryToNumber(value, out var number)
            ? number
            : throw new DslRuntimeException($"Expected a number for {what}, got '{ToText(value)}'");

    public static bool ToBoolean(object? value, string what = "value")
    {
        if (value is bool flag) return flag;
        var text = ToText(value).Trim();
        if (text.Equals("true", StringComparison.OrdinalIgnoreCase)) return true;
        if (text.Equals("false", StringComparison.OrdinalIgnoreCase)) return false;
        throw new DslRuntimeException($"Expected true or false for {what}, got '{text}'");
    }

    public static DateTime ToDateTime(object? value, string? format = null, string what = "value")
    {
        if (value is DateTime date) return date;
        var text = ToText(value).Trim();
        if (text.Equals("now", StringComparison.OrdinalIgnoreCase)) return DateTime.Now;
        var parsed = string.IsNullOrEmpty(format)
            ? DateTime.TryParse(text, Invariant, DateTimeStyles.None, out date)
            : DateTime.TryParseExact(text, format, Invariant, DateTimeStyles.None, out date);
        return parsed ? date : throw new DslRuntimeException($"Expected a date/time for {what}, got '{text}'");
    }

    /// <summary>
    /// The value typed text stands for: true/false, null, a number (not with leading zeros, so
    /// codes such as 034 stay text), a JSON object/array when it starts with { or [, else the text.
    /// </summary>
    public static object? InferLiteral(string text)
    {
        var trimmed = text.Trim();
        if (trimmed is "true" or "false") return trimmed == "true";
        if (trimmed is "null") return null;
        if (trimmed.StartsWith('{') || trimmed.StartsWith('[')) return JsonData.TryParse(trimmed) ?? text;
        var digits = trimmed.TrimStart('-');
        var leadingZero = digits.Length > 1 && digits[0] == '0' && digits[1] != '.';
        return !leadingZero && decimal.TryParse(trimmed, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, Invariant, out var number)
            ? number
            : text;
    }

    /// <summary>Truthiness for bare operands in conditions (<c>if --condition:$flag$</c>).</summary>
    public static bool IsTruthy(object? value) => value switch
    {
        null => false,
        bool flag => flag,
        decimal number => number != 0,
        string text => text.Length > 0 && !text.Equals("false", StringComparison.OrdinalIgnoreCase) && text != "0",
        ICollection collection => collection.Count > 0,
        _ => true,
    };

    /// <summary>
    /// Converts a value to a declared DSL variable type (set/input). Text is read as the type's
    /// literal: <c>42</c>, <c>true</c>, <c>now</c> / <c>2026-09-30 14:30</c>, a JSON array for a list,
    /// a JSON object for a dictionary or record, <c>{"columns": [...], "rows": [[...]]}</c> for a data table.
    /// </summary>
    public static object? ToType(object? value, string type) => type.ToLowerInvariant() switch
    {
        "string" => ToText(value),
        "number" => value is null || ToText(value) == string.Empty ? 0m : ToNumber(value),
        "boolean" => value is not null && ToText(value) != string.Empty && ToBoolean(value),
        "datetime" => value is null || ToText(value) == string.Empty ? DateTime.Now : ToDateTime(value),
        "list" => ToList(value),
        "dictionary" or "record" => ToDictionary(value, type),
        "datatable" => DataTableValue.From(value),
        _ => value,
    };

    private static List<object?> ToList(object? value) => value switch
    {
        null => [],
        DataTableValue table => [.. table],
        IEnumerable<object?> items when value is not string => items.ToList(),
        string text when text.Trim().Length == 0 => [],
        string text when text.TrimStart().StartsWith('[') => JsonData.Parse(text) as List<object?>
            ?? throw new DslRuntimeException($"Expected a list (a JSON array such as [\"a\", \"b\"]), got '{text}'"),
        // Older tasks: any other value becomes a one-item list.
        _ => [value],
    };

    private static Dictionary<string, object?> ToDictionary(object? value, string type) => value switch
    {
        IDictionary<string, object?> dictionary => new Dictionary<string, object?>(dictionary, StringComparer.OrdinalIgnoreCase),
        string text when text.TrimStart().StartsWith('{') => JsonData.Parse(text) is IDictionary<string, object?> parsed
            ? new Dictionary<string, object?>(parsed, StringComparer.OrdinalIgnoreCase)
            : throw new DslRuntimeException($"Expected a {type} (a JSON object such as {{\"name\": \"Ali\"}}), got '{text}'"),
        // Older tasks: anything else (empty text included) starts an empty dictionary.
        _ => NewRecord(),
    };
}
