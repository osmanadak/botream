using System.Collections;
using System.Text.Json;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Hosting;

/// <summary>Converts between wire JSON and DSL values (records, lists, decimals, text, booleans, dates).</summary>
public static class JsonValues
{
    public static object? FromJson(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Object => element.EnumerateObject().Aggregate(ValueConverter.NewRecord(), (record, property) =>
        {
            record[property.Name] = FromJson(property.Value);
            return record;
        }),
        JsonValueKind.Array => element.EnumerateArray().Select(FromJson).ToList(),
        JsonValueKind.String => element.GetString(),
        JsonValueKind.Number => element.TryGetDecimal(out var number) ? number : element.GetDouble(),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null,
    };

    public static Dictionary<string, object?> RecordFromJson(JsonElement element) =>
        element.ValueKind == JsonValueKind.Object ? (Dictionary<string, object?>)FromJson(element)! : ValueConverter.NewRecord();

    /// <summary>
    /// A JSON-safe copy of a DSL value. Anything that is not data (sessions, handles) becomes its
    /// text form, so serialization can never fail on an output.
    /// </summary>
    public static object? ToJson(object? value) => value switch
    {
        null or string or bool or decimal or int or long or double => value,
        DateTime date => date.ToString("O"),
        DateTimeOffset offset => offset.ToString("O"),
        IDictionary<string, object?> record => record.ToDictionary(pair => pair.Key, pair => ToJson(pair.Value)),
        IEnumerable items => items.Cast<object?>().Select(ToJson).ToList(),
        _ => ValueConverter.ToText(value),
    };
}
