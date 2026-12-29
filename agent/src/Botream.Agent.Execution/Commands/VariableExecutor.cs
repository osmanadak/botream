using System.Collections;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>variable --action:... --name:var [--output:result]</c>. Operations read <c>--name</c> and write
/// the result to <c>--output</c>, or back into <c>--name</c> (in place) when no output is given.
/// </summary>
public sealed class VariableExecutor : ICommandExecutor
{
    private static readonly TimeSpan RegexTimeout = TimeSpan.FromSeconds(2);

    public string CommandType => "variable";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        var name = command.Param("name");
        object? Target() => context.GetVariable(name ?? throw new DslRuntimeException("Missing required parameter --name"));
        string TargetText() => ValueConverter.ToText(Target());
        decimal TargetNumber() => ValueConverter.ToNumber(Target(), $"${name}$");
        DateTime TargetDate() => ValueConverter.ToDateTime(Target(), what: $"${name}$");
        List<object?> TargetList() => Target() as List<object?> ?? throw new DslRuntimeException($"${name}$ is not a list");
        Dictionary<string, object?> TargetDictionary() =>
            Target() as Dictionary<string, object?> ?? throw new DslRuntimeException($"${name}$ is not a dictionary");
        // A list of records (e.g. from an older agent or a list variable) works as a data table too.
        DataTableValue TargetTable() => Target() switch
        {
            DataTableValue table => table,
            List<object?> rows when rows.All(row => row is IDictionary<string, object?>) => DataTableValue.From(rows),
            _ => throw new DslRuntimeException($"${name}$ is not a data table"),
        };
        string Column(DataTableValue table, bool mustExist)
        {
            var column = command.Text(context, "column").Trim();
            var existing = table.Columns.FirstOrDefault(candidate => candidate.Equals(column, StringComparison.OrdinalIgnoreCase));
            if (existing is not null) return mustExist ? existing : throw new DslRuntimeException($"${name}$ already has a column '{existing}'");
            return mustExist
                ? throw new DslRuntimeException($"${name}$ has no column '{column}' (columns: {string.Join(", ", table.Columns)})")
                : column;
        }
        object? Value() => command.Value(context, "value");
        string ValueText() => command.Text(context, "value");
        decimal ValueNumber() => command.Number(context, "value");
        int IntParam(string param) => (int)command.Number(context, param);

        object? result = action switch
        {
            "assign" => Value(),

            // ── String ──
            "substring" => Substring(TargetText(), IntParam("start"), command.Param("length") is null ? null : IntParam("length")),
            "replace" => TargetText().Replace(command.Text(context, "old"), command.Text(context, "new"), StringComparison.Ordinal),
            "trim" => TargetText().Trim(),
            "trimleft" => TargetText().TrimStart(),
            "trimright" => TargetText().TrimEnd(),
            "uppercase" => TargetText().ToUpperInvariant(),
            "lowercase" => TargetText().ToLowerInvariant(),
            "length" => (decimal)TargetText().Length,
            "startswith" => TargetText().StartsWith(ValueText(), StringComparison.Ordinal),
            "endswith" => TargetText().EndsWith(ValueText(), StringComparison.Ordinal),
            "split" => TargetText().Split(command.Text(context, "separator")).Cast<object?>().ToList(),
            "concat" => TargetText() + ValueText(),
            "padleft" => TargetText().PadLeft(IntParam("totalwidth"), PaddingChar(command, context)),
            "padright" => TargetText().PadRight(IntParam("totalwidth"), PaddingChar(command, context)),
            "format" => Target() is DateTime date
                ? date.ToString(command.Text(context, "format"), CultureInfo.InvariantCulture)
                : string.Format(CultureInfo.InvariantCulture, command.Text(context, "format"), FormatArgs(command, context, Target())),
            "regex" => Regex.Matches(TargetText(), command.Text(context, "pattern"), RegexOptions.None, RegexTimeout).Select(match => (object?)match.Value).ToList(),
            "regexreplace" => Regex.Replace(TargetText(), command.Text(context, "pattern"), command.Text(context, "replacement", string.Empty), RegexOptions.None, RegexTimeout),
            "regexmatch" => Regex.IsMatch(TargetText(), command.Text(context, "pattern"), RegexOptions.None, RegexTimeout),
            "tostring" => TargetText(),
            "titlecase" => CultureInfo.InvariantCulture.TextInfo.ToTitleCase(TargetText().ToLowerInvariant()),
            "isempty" => Target() switch
            {
                null => true,
                ICollection collection => collection.Count == 0,
                var other => ValueConverter.ToText(other).Trim().Length == 0,
            },
            "isnumber" => Target() is not bool && ValueConverter.TryToNumber(Target(), out _),
            "lastindexof" => (decimal)TargetText().LastIndexOf(ValueText(), StringComparison.Ordinal),
            "repeat" => IntParam("count") is var count and >= 0
                ? string.Concat(Enumerable.Repeat(TargetText(), count))
                : throw new DslRuntimeException("--count cannot be negative"),
            "between" => Between(TargetText(), command.Text(context, "start", string.Empty), command.Text(context, "end", string.Empty)),
            "base64encode" => Convert.ToBase64String(Encoding.UTF8.GetBytes(TargetText())),
            "base64decode" => FromBase64(TargetText()),
            "urlencode" => Uri.EscapeDataString(TargetText()),
            "urldecode" => Uri.UnescapeDataString(TargetText().Replace('+', ' ')),
            "hash" => Hash(TargetText(), command.Text(context, "algorithm", "sha256")),

            // ── Conversions ──
            "tonumber" => ValueConverter.ToNumber(Target(), $"${name}$"),
            "toboolean" => ValueConverter.ToBoolean(Target(), $"${name}$"),
            "todatetime" => ValueConverter.ToDateTime(Target(), command.Param("format") is null ? null : command.Text(context, "format"), $"${name}$"),

            // ── Shared by several types ──
            "contains" => Target() switch
            {
                List<object?> list => list.Any(item => Same(item, Value())),
                Dictionary<string, object?> dictionary => dictionary.ContainsKey(ValueText()),
                var other => ValueConverter.ToText(other).Contains(ValueText(), StringComparison.Ordinal),
            },
            "remove" => Target() switch
            {
                List<object?> list => RemoveItem(list, Value()),
                _ => Remove(TargetText(), IntParam("start"), command.Param("length") is null ? null : IntParam("length")),
            },
            "insert" => Target() switch
            {
                List<object?> list => InsertItem(list, IntParam("index"), Value()),
                _ => TargetText().Insert(IntParam("index"), ValueText()),
            },
            "add" => Target() switch
            {
                List<object?> list => AddItem(list, Value()),
                _ => TargetNumber() + ValueNumber(),
            },
            "count" => Target() switch
            {
                ICollection collection => (decimal)collection.Count,
                var other => (decimal)ValueConverter.ToText(other).Length,
            },
            "clear" => Target() switch
            {
                DataTableValue table => table.Copy([]),
                List<object?> => new List<object?>(),
                Dictionary<string, object?> => ValueConverter.NewRecord(),
                _ => string.Empty,
            },

            // ── Number ──
            "increment" => TargetNumber() + command.Number(context, "by", 1),
            "decrement" => TargetNumber() - command.Number(context, "by", 1),
            "subtract" => TargetNumber() - ValueNumber(),
            "multiply" => TargetNumber() * ValueNumber(),
            "divide" => ValueNumber() == 0 ? throw new DslRuntimeException("Division by zero") : TargetNumber() / ValueNumber(),
            "modulo" => ValueNumber() == 0 ? throw new DslRuntimeException("Division by zero") : TargetNumber() % ValueNumber(),
            "round" => Math.Round(TargetNumber(), Math.Max(0, (int)command.Number(context, "decimals", 0)), MidpointRounding.AwayFromZero),
            "abs" => Math.Abs(TargetNumber()),
            "floor" => Math.Floor(TargetNumber()),
            "ceiling" => Math.Ceiling(TargetNumber()),
            "truncate" => Math.Truncate(TargetNumber()),
            "sqrt" => TargetNumber() < 0
                ? throw new DslRuntimeException($"Cannot take the square root of a negative number ({TargetNumber()})")
                : (decimal)Math.Sqrt((double)TargetNumber()),
            "power" => (decimal)Math.Pow((double)TargetNumber(), (double)ValueNumber()),
            "min" => Math.Min(TargetNumber(), ValueNumber()),
            "max" => Math.Max(TargetNumber(), ValueNumber()),
            "random" => (decimal)Random.Shared.Next((int)command.Number(context, "min"), (int)command.Number(context, "max") + 1),

            // ── List ──
            "removeat" => RemoveAt(TargetList(), IntParam("index")),
            "indexof" => Target() is List<object?> indexList
                ? (decimal)indexList.FindIndex(item => Same(item, Value()))
                : (decimal)TargetText().IndexOf(ValueText(), StringComparison.Ordinal),
            "sort" => Target() switch
            {
                DataTableValue table => table.Copy(Sort(table, command.Param("column") is null ? null : command.Text(context, "column"), command.Bool(context, "ascending", true))),
                List<object?> sortList => Sort(sortList, command.Param("column") is null ? null : command.Text(context, "column"), command.Bool(context, "ascending", true)),
                _ => throw new DslRuntimeException($"${name}$ is not a list or data table"),
            },
            "reverse" => Target() switch
            {
                DataTableValue table => table.Copy(Enumerable.Reverse(table)),
                List<object?> reverseList => Enumerable.Reverse(reverseList).ToList(),
                var other => new string(ValueConverter.ToText(other).Reverse().ToArray()),
            },
            // A data table joins another table (--with); a list joins its items into text.
            "join" when command.Param("with") is not null => DataTableOperations.Join(
                TargetTable(),
                OtherTable(command.Value(context, "with"), command.Required("with")),
                command.Text(context, "on"),
                command.Text(context, "type", "inner"),
                $"${name}$",
                command.Required("with")),
            "join" => string.Join(command.Text(context, "separator", ", "), TargetList().Select(ValueConverter.ToText)),
            "getat" => At(TargetList(), IntParam("index")),
            "setat" => SetAt(TargetList(), IntParam("index"), Value()),

            // ── Dictionary ──
            "addkey" => With(TargetDictionary(), dictionary => dictionary[command.Text(context, "key")] = Value()),
            "removekey" => With(TargetDictionary(), dictionary => dictionary.Remove(command.Text(context, "key"))),
            "getvalue" => TargetDictionary().TryGetValue(command.Text(context, "key"), out var found)
                ? found
                : throw new DslRuntimeException($"Key '{command.Text(context, "key")}' not found in ${name}$"),
            "containskey" => TargetDictionary().ContainsKey(command.Text(context, "key")),
            "keys" => TargetDictionary().Keys.Cast<object?>().ToList(),
            "values" => TargetDictionary().Values.ToList(),

            // ── DateTime ──
            "now" => DateTime.Now,
            "adddays" => TargetDate().AddDays((double)ValueNumber()),
            "addhours" => TargetDate().AddHours((double)ValueNumber()),
            "addminutes" => TargetDate().AddMinutes((double)ValueNumber()),
            "addseconds" => TargetDate().AddSeconds((double)ValueNumber()),
            "addmonths" => TargetDate().AddMonths((int)ValueNumber()),
            "addyears" => TargetDate().AddYears((int)ValueNumber()),
            "datediff" => (decimal)(TargetDate() - ValueConverter.ToDateTime(Value(), what: "--value")).TotalDays,
            "parse" => ValueConverter.ToDateTime(Value(), command.Param("format") is null ? null : command.Text(context, "format"), "--value"),
            "getpart" => GetPart(TargetDate(), command.Required("part")),

            // ── Boolean ──
            "toggle" => !ValueConverter.ToBoolean(Target(), $"${name}$"),
            "and" => ValueConverter.ToBoolean(Target(), $"${name}$") && ValueConverter.ToBoolean(Value(), "--value"),
            "or" => ValueConverter.ToBoolean(Target(), $"${name}$") || ValueConverter.ToBoolean(Value(), "--value"),
            "not" => !ValueConverter.ToBoolean(Target(), $"${name}$"),

            // ── DataTable ──
            "addrow" => With(TargetTable(), table => table.AddRow(RowValue(Value()))),
            "removerow" => TargetTable().Copy(RemoveAt(TargetTable(), IntParam("index"))),
            "getrow" => At(TargetTable(), IntParam("index")) is IDictionary<string, object?> row
                ? new Dictionary<string, object?>(row, StringComparer.OrdinalIgnoreCase)
                : null,
            "rowcount" => (decimal)TargetTable().Count,
            "columncount" => (decimal)TargetTable().Columns.Count,
            "columns" => TargetTable().Columns.Select(column => (object?)column).ToList(),
            "addcolumn" => AddColumn(TargetTable(), Column(TargetTable(), mustExist: false), command, context),
            "distinct" => DataTableOperations.Distinct(TargetTable(), DataTableOperations.ColumnsOf(TargetTable(), command.Text(context, "columns", string.Empty), $"${name}$")),
            "groupby" => DataTableOperations.GroupBy(
                TargetTable(),
                DataTableOperations.ColumnsOf(TargetTable(), command.Text(context, "columns"), $"${name}$"),
                DataTableOperations.ParseAggregates(command.Text(context, "aggregates", string.Empty)),
                $"${name}$"),
            "lookup" => DataTableOperations.Lookup(
                TargetTable(),
                Column(TargetTable(), mustExist: true),
                Value(),
                command.Text(context, "return", string.Empty).Trim() is { Length: > 0 } returned ? DataTableOperations.ColumnOf(TargetTable(), returned, $"${name}$") : null,
                command.Value(context, "default")),
            "aggregate" => DataTableOperations.Calculate(
                command.Text(context, "function"),
                TargetTable(),
                command.Text(context, "column", string.Empty).Trim() is { Length: > 0 } aggregated ? DataTableOperations.ColumnOf(TargetTable(), aggregated, $"${name}$") : string.Empty,
                $"{command.Text(context, "function")} of {command.Text(context, "column", "rows")}"),
            "removecolumn" => RemoveColumn(TargetTable(), Column(TargetTable(), mustExist: true)),
            "getcolumn" => TargetTable().Select(row => Cell(row, Column(TargetTable(), mustExist: true))).ToList(),
            "getcell" => Cell(At(TargetTable(), IntParam("index")), Column(TargetTable(), mustExist: true)),
            "setcell" => SetCell(TargetTable(), IntParam("index"), Column(TargetTable(), mustExist: true), Value()),
            "filter" => Filter(TargetTable(), Column(TargetTable(), mustExist: true), command.Required("operator"), Value()),
            _ => throw new DslRuntimeException($"Unknown variable action '{action}'"),
        };

        var target = command.Param("output") ?? name ?? throw new DslRuntimeException("Missing --output");
        context.SetVariable(target, result);
        return Task.CompletedTask;
    }

    /// <summary>The text after the first <paramref name="start"/> and before the next <paramref name="end"/>; empty when either is missing.</summary>
    private static string Between(string text, string start, string end)
    {
        var from = start.Length == 0 ? 0 : text.IndexOf(start, StringComparison.Ordinal);
        if (from < 0) return string.Empty;
        from += start.Length;
        var to = end.Length == 0 ? text.Length : text.IndexOf(end, from, StringComparison.Ordinal);
        return to < 0 ? string.Empty : text[from..to];
    }

    private static string FromBase64(string text)
    {
        try
        {
            return Encoding.UTF8.GetString(Convert.FromBase64String(text.Trim()));
        }
        catch (FormatException)
        {
            throw new DslRuntimeException("The text is not valid Base64");
        }
    }

    /// <summary>The hash of the text's UTF-8 bytes, as lowercase hex.</summary>
    private static string Hash(string text, string algorithm)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        var hash = algorithm.ToLowerInvariant().Replace("-", string.Empty) switch
        {
            "md5" => MD5.HashData(bytes),
            "sha1" => SHA1.HashData(bytes),
            "sha256" => SHA256.HashData(bytes),
            "sha512" => SHA512.HashData(bytes),
            _ => throw new DslRuntimeException($"Unknown --algorithm '{algorithm}'. Use md5, sha1, sha256 or sha512"),
        };
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static char PaddingChar(CommandNode command, TaskExecutionContext context)
    {
        var text = command.Text(context, "paddingchar", " ");
        return text.Length == 1 ? text[0] : throw new DslRuntimeException("--paddingchar must be a single character");
    }

    /// <summary>{0} is the variable (a number stays a number, so {0:N2} formats it), {1}… the comma-separated --args.</summary>
    private static object?[] FormatArgs(CommandNode command, TaskExecutionContext context, object? target)
    {
        var args = command.Param("args") is null ? [] : command.Text(context, "args").Split(',').Select(arg => (object?)arg.Trim());
        return [target is decimal number ? number : ValueConverter.ToText(target), .. args];
    }

    private static string Substring(string text, int start, int? length)
    {
        if (start < 0 || start > text.Length) throw new DslRuntimeException($"--start {start} is outside the text (length {text.Length})");
        return length is null ? text[start..] : text.Substring(start, Math.Min(length.Value, text.Length - start));
    }

    private static string Remove(string text, int start, int? length)
    {
        if (start < 0 || start > text.Length) throw new DslRuntimeException($"--start {start} is outside the text (length {text.Length})");
        return length is null ? text.Remove(start) : text.Remove(start, Math.Min(length.Value, text.Length - start));
    }

    private static bool Same(object? a, object? b) =>
        ValueConverter.TryToNumber(a, out var x) && ValueConverter.TryToNumber(b, out var y) && a is not string && b is not string
            ? x == y
            : ValueConverter.ToText(a) == ValueConverter.ToText(b);

    private static int CompareItems(object? a, object? b) =>
        ValueConverter.TryToNumber(a, out var x) && ValueConverter.TryToNumber(b, out var y)
            ? x.CompareTo(y)
            : string.Compare(ValueConverter.ToText(a), ValueConverter.ToText(b), StringComparison.OrdinalIgnoreCase);

    private static List<object?> AddItem(List<object?> list, object? item) => [.. list, item];

    private static List<object?> RemoveItem(List<object?> list, object? item)
    {
        var copy = list.ToList();
        var index = copy.FindIndex(existing => Same(existing, item));
        if (index >= 0) copy.RemoveAt(index);
        return copy;
    }

    private static List<object?> InsertItem(List<object?> list, int index, object? item)
    {
        if (index < 0 || index > list.Count) throw new DslRuntimeException($"--index {index} is out of range (count {list.Count})");
        var copy = list.ToList();
        copy.Insert(index, item);
        return copy;
    }

    private static List<object?> RemoveAt(List<object?> list, int index)
    {
        At(list, index);
        var copy = list.ToList();
        copy.RemoveAt(index);
        return copy;
    }

    private static object? At(List<object?> list, int index) =>
        index >= 0 && index < list.Count ? list[index] : throw new DslRuntimeException($"--index {index} is out of range (count {list.Count})");

    private static List<object?> SetAt(List<object?> list, int index, object? value)
    {
        At(list, index);
        var copy = list.ToList();
        copy[index] = value;
        return copy;
    }

    private static Dictionary<string, object?> With(Dictionary<string, object?> dictionary, Action<Dictionary<string, object?>> change)
    {
        var copy = new Dictionary<string, object?>(dictionary, StringComparer.OrdinalIgnoreCase);
        change(copy);
        return copy;
    }

    private static DataTableValue With(DataTableValue table, Action<DataTableValue> change)
    {
        var copy = table.Copy();
        change(copy);
        return copy;
    }

    /// <summary><c>join --with</c>: a data table, or a list of records.</summary>
    private static DataTableValue OtherTable(object? value, string raw) => value switch
    {
        DataTableValue table => table,
        List<object?> rows when rows.All(row => row is IDictionary<string, object?>) => DataTableValue.From(rows),
        _ => throw new DslRuntimeException($"--with: {raw} is not a data table"),
    };

    /// <summary>
    /// <c>addcolumn --column [--value]</c>: the new column is empty, or holds <c>--value</c> in every row. The
    /// value is worked out per row with <c>$row$</c> set to that row (the task's own <c>$row$</c>, if any, is
    /// restored afterwards): a formula (<c>=$row.Price$ * $row.Qty$</c>) is calculated, other text has its
    /// references filled in and is read as a literal (<c>0</c> is a number).
    /// </summary>
    private static DataTableValue AddColumn(DataTableValue table, string column, CommandNode command, TaskExecutionContext context)
    {
        var copy = table.Copy();
        copy.AddColumn(column);
        // Every row has the new column (empty until a value is calculated).
        foreach (var row in copy.Cast<IDictionary<string, object?>>()) row[column] = null;
        if (command.Param("value") is not { } raw) return copy;
        var formula = command.IsFormula("value");
        for (var index = 0; index < copy.Count; index++)
        {
            var row = (IDictionary<string, object?>)copy[index]!;
            var current = new Dictionary<string, object?>(row, StringComparer.OrdinalIgnoreCase);
            current.Remove(column);
            try
            {
                row[column] = context.WithVariable("row", current, () => formula ? context.EvaluateFormula(raw) : context.EvaluateTyped(raw));
            }
            catch (DslRuntimeException exception)
            {
                throw new DslRuntimeException($"Column '{column}', row {index}: {exception.Message}");
            }
        }
        return copy;
    }

    /// <summary><c>addrow --value</c>: a record variable, or a JSON object written in place.</summary>
    private static object? RowValue(object? value) => value switch
    {
        string text when text.TrimStart().StartsWith('{') => JsonData.Parse(text),
        _ => value,
    };

    private static object? Cell(object? row, string column) =>
        row is IDictionary<string, object?> record && record.TryGetValue(column, out var value) ? value : null;

    private static DataTableValue SetCell(DataTableValue table, int index, string column, object? value)
    {
        At(table, index);
        var copy = table.Copy();
        ((IDictionary<string, object?>)copy[index]!)[column] = value;
        return copy;
    }

    private static DataTableValue RemoveColumn(DataTableValue table, string column)
    {
        var rows = table.Cast<IDictionary<string, object?>>().Select(row =>
        {
            var copy = new Dictionary<string, object?>(row, StringComparer.OrdinalIgnoreCase);
            copy.Remove(column);
            return (object?)copy;
        });
        return new DataTableValue(table.Columns.Where(existing => existing != column), rows);
    }

    private static DataTableValue Filter(DataTableValue table, string column, string op, object? value) =>
        table.Copy(table.Where(row => ConditionEvaluator.CompareValues(Cell(row, column), op, value)));

    /// <summary>Numbers numerically, everything else as text; by <paramref name="column"/> for rows of records.</summary>
    private static List<object?> Sort(List<object?> items, string? column, bool ascending)
    {
        var comparer = Comparer<object?>.Create(column is null ? CompareItems : (a, b) => CompareItems(Cell(a, column), Cell(b, column)));
        return ascending ? items.Order(comparer).ToList() : items.OrderDescending(comparer).ToList();
    }

    private static decimal GetPart(DateTime date, string part) => part.ToLowerInvariant() switch
    {
        "year" => date.Year,
        "month" => date.Month,
        "day" => date.Day,
        "hour" => date.Hour,
        "minute" => date.Minute,
        "second" => date.Second,
        "millisecond" => date.Millisecond,
        "dayofweek" => (int)date.DayOfWeek,
        "dayofyear" => date.DayOfYear,
        _ => throw new DslRuntimeException($"Unknown date part '{part}'"),
    };
}
