using System.Collections;
using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Task1.Agent.Execution.Engine;

namespace Task1.Agent.Execution.Variables;

/// <summary>
/// JSON ⇄ DSL values: objects are records, arrays lists, numbers decimals. Paths address a part
/// of a document: <c>data.items[0].name</c>, <c>["first name"]</c> for keys with spaces or dots;
/// a leading <c>$</c> (JSONPath style) is allowed and an empty path is the whole document.
/// </summary>
public static class JsonData
{
    private static readonly JsonSerializerOptions Compact = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static readonly JsonSerializerOptions Indented = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, WriteIndented = true };

    /// <summary>Parses JSON text; invalid JSON is a task error that says where it broke.</summary>
    public static object? Parse(string text)
    {
        try
        {
            using var document = JsonDocument.Parse(text, new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
            return FromJson(document.RootElement);
        }
        catch (JsonException exception)
        {
            throw new DslRuntimeException($"Invalid JSON (line {exception.LineNumber + 1}, position {exception.BytePositionInLine + 1}): {Shorten(text)}");
        }
    }

    /// <summary>The parsed object or array, or null when the text is not a JSON object/array.</summary>
    public static object? TryParse(string text)
    {
        var trimmed = text.TrimStart();
        if (trimmed.Length == 0 || (trimmed[0] != '{' && trimmed[0] != '[')) return null;
        try
        {
            return Parse(text);
        }
        catch (DslRuntimeException)
        {
            return null;
        }
    }

    public static string Serialize(object? value, bool indented = false) => JsonSerializer.Serialize(value, indented ? Indented : Compact);

    // ─── Paths ─────────────────────────────────────────────────────────

    /// <summary>One step of a path: a key of an object or an index into an array.</summary>
    public readonly record struct Segment(string? Key, int Index)
    {
        public override string ToString() => Key is null ? $"[{Index}]" : Key;
    }

    public static IReadOnlyList<Segment> ParsePath(string path)
    {
        var segments = new List<Segment>();
        var text = path.Trim();
        var i = text.StartsWith('$') ? 1 : 0;
        while (i < text.Length)
        {
            var c = text[i];
            if (c == '.')
            {
                i++;
                continue;
            }
            if (c == '[')
            {
                var end = text.IndexOf(']', i);
                if (end < 0) throw InvalidPath(path, "missing ]");
                var inside = text[(i + 1)..end].Trim();
                if (inside.Length >= 2 && (inside[0] is '"' or '\'') && inside[^1] == inside[0]) segments.Add(new Segment(inside[1..^1], -1));
                else if (int.TryParse(inside, NumberStyles.None, CultureInfo.InvariantCulture, out var index)) segments.Add(new Segment(null, index));
                else throw InvalidPath(path, $"'[{inside}]' is neither an index nor a quoted key");
                i = end + 1;
                continue;
            }
            var start = i;
            while (i < text.Length && text[i] is not ('.' or '[')) i++;
            segments.Add(new Segment(text[start..i].Trim(), -1));
        }
        return segments;
    }

    /// <summary>The value at the path; false when a key or index along the way does not exist.</summary>
    public static bool TryGet(object? root, string path, out object? value)
    {
        value = root;
        foreach (var segment in ParsePath(path))
        {
            if (!TryStep(value, segment, out value)) return false;
        }
        return true;
    }

    public static object? Get(object? root, string path)
    {
        var current = root;
        var walked = new StringBuilder();
        foreach (var segment in ParsePath(path))
        {
            if (!TryStep(current, segment, out var next))
            {
                var where = walked.Length == 0 ? "the document" : $"'{walked}'";
                throw new DslRuntimeException(segment.Key is null
                    ? $"JSON path '{path}': {where} has no item [{segment.Index}] ({Describe(current)})"
                    : $"JSON path '{path}': {where} has no key '{segment.Key}' ({Describe(current)})");
            }
            Append(walked, segment);
            current = next;
        }
        return current;
    }

    /// <summary>
    /// Sets the value at the path and returns the (possibly new) root. Missing objects on the way
    /// are created; an index equal to the array's length appends.
    /// </summary>
    public static object? Set(object? root, string path, object? value)
    {
        var segments = ParsePath(path);
        if (segments.Count == 0) return value;
        root ??= segments[0].Key is null ? new List<object?>() : ValueConverter.NewRecord();
        var current = root;
        for (var i = 0; i < segments.Count; i++)
        {
            var segment = segments[i];
            var last = i == segments.Count - 1;
            object? Fresh() => last ? value : segments[i + 1].Key is null ? new List<object?>() : ValueConverter.NewRecord();

            if (segment.Key is not null)
            {
                if (current is not IDictionary<string, object?> record) throw new DslRuntimeException($"JSON path '{path}': '{segment.Key}' needs an object, found {Describe(current)}");
                var key = ExistingKey(record, segment.Key) ?? segment.Key;
                record.TryGetValue(key, out var next);
                if (last || next is null) record[key] = next = Fresh();
                current = next;
            }
            else
            {
                if (current is not IList list) throw new DslRuntimeException($"JSON path '{path}': [{segment.Index}] needs an array, found {Describe(current)}");
                if (segment.Index > list.Count) throw new DslRuntimeException($"JSON path '{path}': index {segment.Index} is past the end (count {list.Count})");
                if (segment.Index == list.Count) list.Add(Fresh());
                else if (last || list[segment.Index] is null) list[segment.Index] = Fresh();
                current = list[segment.Index];
            }
        }
        return root;
    }

    /// <summary>Removes the key or array item at the path; false when it does not exist.</summary>
    public static bool Remove(object? root, string path)
    {
        var segments = ParsePath(path);
        if (segments.Count == 0) throw new DslRuntimeException("JSON path is empty: say which key or item to remove");
        var parentPath = segments.Take(segments.Count - 1).ToList();
        var parent = root;
        foreach (var segment in parentPath)
        {
            if (!TryStep(parent, segment, out parent)) return false;
        }
        var target = segments[^1];
        switch (parent)
        {
            case IDictionary<string, object?> record when target.Key is not null:
                return ExistingKey(record, target.Key) is { } key && record.Remove(key);
            case IList list when target.Key is null && target.Index < list.Count:
                list.RemoveAt(target.Index);
                return true;
            default:
                return false;
        }
    }

    /// <summary>
    /// An array of objects as a data table (a list of records with the same columns). Nested
    /// objects become <c>parent.child</c> columns, nested arrays JSON text, plain values a Value column.
    /// </summary>
    public static List<object?> ToTable(object? value)
    {
        var items = value switch
        {
            IList list => list.Cast<object?>().ToList(),
            IDictionary<string, object?> single => [single],
            _ => throw new DslRuntimeException($"Expected a JSON array of objects, found {Describe(value)}"),
        };
        var rows = items.Select(item =>
        {
            var row = ValueConverter.NewRecord();
            if (item is IDictionary<string, object?> record) Flatten(record, string.Empty, row);
            else row["Value"] = item;
            return row;
        }).ToList();

        // Every row gets every column (first-seen order), so the table exports cleanly to Excel.
        var columns = rows.SelectMany(row => row.Keys).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return rows.Select(row =>
        {
            var full = ValueConverter.NewRecord();
            foreach (var column in columns) full[column] = row.GetValueOrDefault(column);
            return (object?)full;
        }).ToList();
    }

    private static void Flatten(IDictionary<string, object?> record, string prefix, Dictionary<string, object?> row)
    {
        foreach (var (key, value) in record)
        {
            var column = prefix + key;
            switch (value)
            {
                case IDictionary<string, object?> nested: Flatten(nested, column + ".", row); break;
                case IList: row[column] = Serialize(value); break;
                default: row[column] = value; break;
            }
        }
    }

    public static string Describe(object? value) => value switch
    {
        null => "null",
        IDictionary<string, object?> record => record.Count == 0 ? "an empty object" : $"an object with keys {string.Join(", ", record.Keys.Take(8))}{(record.Count > 8 ? ", …" : string.Empty)}",
        IList list => $"an array of {list.Count}",
        string => "text",
        decimal => "a number",
        bool => "true/false",
        _ => value.GetType().Name,
    };

    private static bool TryStep(object? current, Segment segment, out object? next)
    {
        next = null;
        if (segment.Key is not null)
        {
            if (current is not IDictionary<string, object?> record || ExistingKey(record, segment.Key) is not { } key) return false;
            next = record[key];
            return true;
        }
        if (current is not IList list || segment.Index >= list.Count) return false;
        next = list[segment.Index];
        return true;
    }

    /// <summary>The exact key, or one differing only in case (API field names are often camelCase).</summary>
    private static string? ExistingKey(IDictionary<string, object?> record, string key) =>
        record.ContainsKey(key) ? key : record.Keys.FirstOrDefault(candidate => candidate.Equals(key, StringComparison.OrdinalIgnoreCase));

    private static void Append(StringBuilder walked, Segment segment)
    {
        if (segment.Key is null) walked.Append('[').Append(segment.Index).Append(']');
        else walked.Append(walked.Length == 0 ? string.Empty : ".").Append(segment.Key);
    }

    private static DslRuntimeException InvalidPath(string path, string reason) => new($"Invalid JSON path '{path}': {reason}");

    private static string Shorten(string text)
    {
        var single = text.ReplaceLineEndings(" ").Trim();
        return single.Length > 80 ? single[..79] + "…" : single;
    }

    private static object? FromJson(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Object => element.EnumerateObject().Aggregate(ValueConverter.NewRecord(), (record, property) =>
        {
            record[property.Name] = FromJson(property.Value);
            return record;
        }),
        JsonValueKind.Array => element.EnumerateArray().Select(FromJson).ToList(),
        JsonValueKind.String => element.GetString(),
        JsonValueKind.Number => element.TryGetDecimal(out var number) ? number : (object?)element.GetDouble().ToString(CultureInfo.InvariantCulture),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null,
    };
}
