using System.Globalization;
using System.Text.RegularExpressions;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Variables;

/// <summary>
/// The data table operations of <c>datatable --action:join|distinct|groupby|lookup|aggregate</c>
/// (run as the <c>variable</c> command). Every operation returns a new value; the input tables are not
/// changed. Columns are matched ignoring case. Values are compared as keys: numbers by value (also when
/// written as text, <c>1</c> = <c>"1.0"</c>, but not codes with a leading zero such as <c>007</c>),
/// dates by value and text ignoring case and surrounding spaces; empty values never match in a join.
/// </summary>
/// <remarks>The <c>--aggregates</c> and <c>--on</c> formats follow packages/shared/src/dsl/data-tables.ts.</remarks>
public static partial class DataTableOperations
{
    /// <summary>The functions of <c>--aggregates</c> and <c>aggregate --function</c>.</summary>
    public static readonly IReadOnlyList<string> Functions = ["sum", "count", "avg", "min", "max", "first", "last"];

    /// <summary>One calculation of a group: <c>Total=sum(Amount)</c>; <c>count()</c> has no column.</summary>
    public sealed record Aggregate(string Name, string Function, string Column);

    /// <summary>The table's own name for <paramref name="column"/> (ignoring case), or a clear error.</summary>
    public static string ColumnOf(DataTableValue table, string column, string tableName)
    {
        var wanted = column.Trim();
        return table.Columns.FirstOrDefault(existing => existing.Equals(wanted, StringComparison.OrdinalIgnoreCase))
            ?? throw new DslRuntimeException($"{tableName} has no column '{wanted}' (columns: {(table.Columns.Count == 0 ? "none" : string.Join(", ", table.Columns))})");
    }

    /// <summary><c>Email, Name</c> → the table's columns; empty text → no columns.</summary>
    public static List<string> ColumnsOf(DataTableValue table, string text, string tableName) =>
        text.Split(',').Select(part => part.Trim()).Where(part => part.Length > 0).Select(part => ColumnOf(table, part, tableName)).ToList();

    /// <summary>The value of a cell (null when the row has no such column).</summary>
    public static object? Cell(object? row, string column) =>
        row is IDictionary<string, object?> record && record.TryGetValue(column, out var value) ? value : null;

    /// <summary>
    /// The comparison key of a value: numbers (and number text without a leading zero) by value, dates
    /// by value, true/false, other text ignoring case and outer spaces; null for an empty value.
    /// </summary>
    public static string? Key(object? value)
    {
        switch (value)
        {
            case null:
                return null;
            case bool flag:
                return flag ? "b:true" : "b:false";
            case DateTime date:
                return "d:" + date.ToString("O", CultureInfo.InvariantCulture);
            case decimal or int or long or double or float:
                return "n:" + Normalize(ValueConverter.ToNumber(value));
        }
        var text = ValueConverter.ToText(value).Trim();
        if (text.Length == 0) return null;
        return ValueConverter.InferLiteral(text) is decimal number ? "n:" + Normalize(number) : "t:" + text.ToUpperInvariant();
    }

    /// <summary>1.0 and 1 give the same text.</summary>
    private static string Normalize(decimal number) => number.ToString("G29", CultureInfo.InvariantCulture);

    private static string? RowKey(object? row, IReadOnlyList<string> columns)
    {
        var parts = new List<string>(columns.Count);
        foreach (var column in columns)
        {
            var key = Key(Cell(row, column));
            if (key is null) return null;
            parts.Add(key);
        }
        return string.Join("\u001f", parts);
    }

    /// <summary>A key for duplicates and groups: empty values are equal to each other here.</summary>
    private static string GroupKey(object? row, IReadOnlyList<string> columns) =>
        string.Join("\u001f", columns.Select(column => Key(Cell(row, column)) ?? "\0"));

    // ─── join ────────────────────────────────────────────────────────────

    /// <summary>
    /// <c>join --with --on --type:inner|left|full</c>: every row of <paramref name="left"/> with the matching
    /// rows of <paramref name="right"/> (in their order); <c>left</c> keeps rows without a match (empty
    /// values), <c>full</c> also adds the rows of <paramref name="right"/> that matched nothing. The columns of
    /// the right table are added, except a key column with the same name as its left key; a name already
    /// taken gets a suffix (<c>Name_2</c>).
    /// </summary>
    public static DataTableValue Join(DataTableValue left, DataTableValue right, string on, string type, string leftName, string rightName)
    {
        var kind = type.Trim().ToLowerInvariant();
        if (kind is not ("inner" or "left" or "full")) throw new DslRuntimeException($"Unknown join --type '{type}'. Use inner, left or full");
        var pairs = on.Split(',').Select(part => part.Trim()).Where(part => part.Length > 0).ToList();
        if (pairs.Count == 0) throw new DslRuntimeException("--on is empty: name the column both tables share, e.g. CustomerId, or Id=CustomerId");
        var leftKeys = new List<string>();
        var rightKeys = new List<string>();
        foreach (var pair in pairs)
        {
            var sides = pair.Split('=').Select(side => side.Trim()).ToArray();
            if (sides.Length > 2 || sides.Any(side => side.Length == 0)) throw new DslRuntimeException($"--on: '{pair}' is not Column or LeftColumn=RightColumn");
            leftKeys.Add(ColumnOf(left, sides[0], leftName));
            rightKeys.Add(ColumnOf(right, sides.Length == 2 ? sides[1] : sides[0], rightName));
        }

        // Result columns: the left table's, then the right table's (renamed when the name is taken).
        var columns = left.Columns.ToList();
        var taken = new HashSet<string>(columns, StringComparer.OrdinalIgnoreCase);
        var rightColumns = new List<(string Source, string Target)>();
        // A right key with the same name as its left key is not repeated; for full joins its value fills the left key.
        var mergedKeys = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < leftKeys.Count; i++)
        {
            if (leftKeys[i].Equals(rightKeys[i], StringComparison.OrdinalIgnoreCase)) mergedKeys[rightKeys[i]] = leftKeys[i];
        }
        foreach (var column in right.Columns)
        {
            if (mergedKeys.ContainsKey(column)) continue;
            var name = column;
            for (var n = 2; !taken.Add(name); n++) name = $"{column}_{n}";
            columns.Add(name);
            rightColumns.Add((column, name));
        }

        var index = new Dictionary<string, List<int>>();
        for (var r = 0; r < right.Count; r++)
        {
            var key = RowKey(right[r], rightKeys);
            if (key is null) continue;
            if (!index.TryGetValue(key, out var rows)) index[key] = rows = [];
            rows.Add(r);
        }

        var result = new DataTableValue(columns);
        var matchedRight = new bool[right.Count];
        foreach (var leftRow in left)
        {
            var key = RowKey(leftRow, leftKeys);
            if (key is not null && index.TryGetValue(key, out var matches))
            {
                foreach (var r in matches)
                {
                    matchedRight[r] = true;
                    result.Add(Combine(result, leftRow, right[r], rightColumns));
                }
            }
            else if (kind != "inner")
            {
                result.Add(Combine(result, leftRow, null, rightColumns));
            }
        }
        if (kind == "full")
        {
            for (var r = 0; r < right.Count; r++)
            {
                if (matchedRight[r]) continue;
                var row = Combine(result, null, right[r], rightColumns);
                foreach (var (rightKey, leftKey) in mergedKeys) row[leftKey] = Cell(right[r], rightKey);
                result.Add(row);
            }
        }
        return result;
    }

    private static Dictionary<string, object?> Combine(DataTableValue result, object? leftRow, object? rightRow, List<(string Source, string Target)> rightColumns)
    {
        var record = ValueConverter.NewRecord();
        foreach (var column in result.Columns) record[column] = null;
        if (leftRow is IDictionary<string, object?> left)
        {
            foreach (var (key, value) in left) record[key] = value;
        }
        if (rightRow is not null)
        {
            foreach (var (source, target) in rightColumns) record[target] = Cell(rightRow, source);
        }
        return record;
    }

    // ─── distinct ────────────────────────────────────────────────────────

    /// <summary>The rows without duplicates (by <paramref name="columns"/>, or all columns when empty); the first of each is kept.</summary>
    public static DataTableValue Distinct(DataTableValue table, IReadOnlyList<string> columns)
    {
        var compared = columns.Count > 0 ? columns : table.Columns;
        var seen = new HashSet<string>();
        return table.Copy(table.Where(row => seen.Add(GroupKey(row, compared))));
    }

    // ─── groupby ─────────────────────────────────────────────────────────

    [GeneratedRegex(@"^(?:([^=(),]+?)\s*=\s*)?([A-Za-z]+)\s*\(\s*([^()]*?)\s*\)$")]
    private static partial Regex AggregatePattern();

    /// <summary>
    /// Reads <c>--aggregates</c>: <c>Total=sum(Amount), Orders=count()</c>; a calculation without a name is
    /// named <c>Sum_Amount</c> (<c>Count</c> for <c>count()</c>).
    /// </summary>
    public static List<Aggregate> ParseAggregates(string text)
    {
        var aggregates = new List<Aggregate>();
        foreach (var part in text.Split(',').Select(item => item.Trim()).Where(item => item.Length > 0))
        {
            var match = AggregatePattern().Match(part);
            if (!match.Success) throw new DslRuntimeException($"--aggregates: '{part}' is not Name=function(Column), e.g. Total=sum(Amount) or Orders=count()");
            var function = match.Groups[2].Value.ToLowerInvariant() is "average" ? "avg" : match.Groups[2].Value.ToLowerInvariant();
            if (!Functions.Contains(function)) throw new DslRuntimeException($"--aggregates: unknown function '{match.Groups[2].Value}' in '{part}'. Use {string.Join(", ", Functions)}");
            var column = match.Groups[3].Value.Trim();
            if (column.Length == 0 && function != "count") throw new DslRuntimeException($"--aggregates: {function}() in '{part}' needs a column, e.g. {function}(Amount)");
            var name = match.Groups[1].Success && match.Groups[1].Value.Trim().Length > 0 ? match.Groups[1].Value.Trim() : DefaultName(function, column);
            if (aggregates.Any(other => other.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) throw new DslRuntimeException($"--aggregates: two calculations are named '{name}'");
            aggregates.Add(new Aggregate(name, function, column));
        }
        return aggregates;
    }

    private static string DefaultName(string function, string column)
    {
        var title = char.ToUpperInvariant(function[0]) + function[1..];
        return column.Length == 0 ? title : $"{title}_{Regex.Replace(column, @"[^\p{L}\p{N}_]+", "_")}";
    }

    /// <summary>
    /// One row per group of equal <paramref name="groupColumns"/> values (in the order the groups first
    /// appear): the group columns, then one column per calculation.
    /// </summary>
    public static DataTableValue GroupBy(DataTableValue table, IReadOnlyList<string> groupColumns, IReadOnlyList<Aggregate> aggregates, string tableName)
    {
        if (groupColumns.Count == 0) throw new DslRuntimeException("--columns is empty: name the columns that form a group, e.g. Department");
        var resolved = aggregates.Select(aggregate => aggregate with { Column = aggregate.Column.Length == 0 ? string.Empty : ColumnOf(table, aggregate.Column, tableName) }).ToList();
        foreach (var aggregate in resolved)
        {
            if (groupColumns.Any(column => column.Equals(aggregate.Name, StringComparison.OrdinalIgnoreCase)))
            {
                throw new DslRuntimeException($"--aggregates: '{aggregate.Name}' is also a group column; choose another name");
            }
        }

        var groups = new List<List<object?>>();
        var byKey = new Dictionary<string, List<object?>>();
        foreach (var row in table)
        {
            var key = GroupKey(row, groupColumns);
            if (!byKey.TryGetValue(key, out var rows))
            {
                byKey[key] = rows = [];
                groups.Add(rows);
            }
            rows.Add(row);
        }

        var result = new DataTableValue([.. groupColumns, .. resolved.Select(aggregate => aggregate.Name)]);
        foreach (var rows in groups)
        {
            var record = ValueConverter.NewRecord();
            foreach (var column in groupColumns) record[column] = Cell(rows[0], column);
            foreach (var aggregate in resolved)
            {
                record[aggregate.Name] = Calculate(aggregate.Function, rows, aggregate.Column, $"{aggregate.Function}({aggregate.Column})");
            }
            result.Add(record);
        }
        return result;
    }

    // ─── aggregate ───────────────────────────────────────────────────────

    /// <summary>
    /// <c>sum</c>, <c>count</c>, <c>avg</c>, <c>min</c>, <c>max</c>, <c>first</c> or <c>last</c> of a column over
    /// <paramref name="rows"/>; empty cells are skipped. <c>count</c> without a column counts the rows; sum
    /// and count of nothing are 0, the others of nothing are empty. min/max compare numbers as numbers,
    /// dates as dates and other values as text.
    /// </summary>
    public static object? Calculate(string function, IReadOnlyList<object?> rows, string column, string what)
    {
        var fn = function.Trim().ToLowerInvariant() is "average" ? "avg" : function.Trim().ToLowerInvariant();
        if (fn == "count" && column.Length == 0) return (decimal)rows.Count;
        if (!Functions.Contains(fn)) throw new DslRuntimeException($"Unknown --function '{function}'. Use {string.Join(", ", Functions)}");
        if (column.Length == 0) throw new DslRuntimeException($"{fn} needs --column");

        var values = rows.Select((row, index) => (Value: Cell(row, column), Row: index))
            .Where(item => item.Value is not null && !(item.Value is string text && text.Trim().Length == 0))
            .ToList();
        switch (fn)
        {
            case "count":
                return (decimal)values.Count;
            case "first":
                return values.Count == 0 ? null : values[0].Value;
            case "last":
                return values.Count == 0 ? null : values[^1].Value;
            case "min":
            case "max":
                if (values.Count == 0) return null;
                var best = values[0].Value;
                foreach (var (value, _) in values.Skip(1))
                {
                    var comparison = Compare(value, best);
                    if (fn == "min" ? comparison < 0 : comparison > 0) best = value;
                }
                return best;
        }

        var numbers = values.Select(item => ValueConverter.TryToNumber(item.Value, out var number)
            ? number
            : throw new DslRuntimeException($"{what}: '{ValueConverter.ToText(item.Value)}' is not a number")).ToList();
        return fn == "sum" ? numbers.Sum() : numbers.Count == 0 ? null : numbers.Sum() / numbers.Count;
    }

    /// <summary>Numbers numerically, dates as dates, everything else as text ignoring case.</summary>
    private static int Compare(object? a, object? b)
    {
        if (a is DateTime x && b is DateTime y) return x.CompareTo(y);
        if (a is not bool && b is not bool && ValueConverter.TryToNumber(a, out var m) && ValueConverter.TryToNumber(b, out var n)) return m.CompareTo(n);
        return string.Compare(ValueConverter.ToText(a), ValueConverter.ToText(b), StringComparison.OrdinalIgnoreCase);
    }

    // ─── lookup ──────────────────────────────────────────────────────────

    /// <summary>
    /// The first row whose <paramref name="column"/> equals <paramref name="value"/> (compared as keys):
    /// its <paramref name="returnColumn"/> value, or the whole row as a record when that is null;
    /// <paramref name="fallback"/> when no row matches.
    /// </summary>
    public static object? Lookup(DataTableValue table, string column, object? value, string? returnColumn, object? fallback)
    {
        var wanted = Key(value);
        foreach (var row in table)
        {
            if (Key(Cell(row, column)) != wanted) continue;
            return returnColumn is null
                ? new Dictionary<string, object?>((IDictionary<string, object?>)row!, StringComparer.OrdinalIgnoreCase)
                : Cell(row, returnColumn);
        }
        return fallback;
    }
}
