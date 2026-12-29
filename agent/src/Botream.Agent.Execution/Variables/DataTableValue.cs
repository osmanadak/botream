using System.Collections;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Variables;

/// <summary>
/// A <c>datatable</c> variable: a list of rows, each a record (column name → value), as database
/// queries and <c>json --action:todatatable</c> produce. It is a <see cref="List{T}"/>, so list
/// operations, loops and <c>$table[0].Name$</c> keep working; <see cref="Columns"/> keeps the
/// column order, also for a table without rows.
/// </summary>
public sealed class DataTableValue : List<object?>
{
    private readonly List<string> _columns = [];

    public DataTableValue()
    {
    }

    public DataTableValue(IEnumerable<string> columns, IEnumerable<object?>? rows = null)
    {
        foreach (var column in columns) AddColumn(column);
        foreach (var row in rows ?? []) AddRow(row);
    }

    /// <summary>Column names in order: the declared ones plus any a row brought in.</summary>
    public IReadOnlyList<string> Columns => _columns;

    public void AddColumn(string name)
    {
        if (string.IsNullOrWhiteSpace(name)) throw new DslRuntimeException("A data table column needs a name");
        if (!_columns.Contains(name, StringComparer.OrdinalIgnoreCase)) _columns.Add(name);
    }

    /// <summary>Appends a record as a row: every column is present (missing ones are empty), new keys become columns.</summary>
    public void AddRow(object? row)
    {
        if (row is not IDictionary<string, object?> record) throw new DslRuntimeException($"A data table row must be a record, got {JsonData.Describe(row)}");
        foreach (var key in record.Keys) AddColumn(key);
        Add(Complete(record));
    }

    /// <summary>A copy with the same columns (operations return new values; variables are not changed behind the task's back).</summary>
    public DataTableValue Copy(IEnumerable<object?>? rows = null) => new(_columns, rows ?? this);

    /// <summary>A record with a key for every column of this table.</summary>
    public Dictionary<string, object?> Complete(IDictionary<string, object?> record)
    {
        var full = ValueConverter.NewRecord();
        foreach (var column in _columns) full[column] = record.TryGetValue(column, out var value) ? value : Lookup(record, column);
        return full;
    }

    private static object? Lookup(IDictionary<string, object?> record, string column) =>
        record.FirstOrDefault(pair => pair.Key.Equals(column, StringComparison.OrdinalIgnoreCase)).Value;

    /// <summary>Any list of records (e.g. from a variable of type list) as a data table.</summary>
    public static DataTableValue From(object? value) => value switch
    {
        DataTableValue table => table.Copy(),
        null => new DataTableValue(),
        string text when text.Trim().Length == 0 => new DataTableValue(),
        string text => Parse(text),
        IDictionary<string, object?> single => new DataTableValue([], [single]),
        IList rows => new DataTableValue([], rows.Cast<object?>()),
        _ => throw new DslRuntimeException($"Expected a data table, got {JsonData.Describe(value)}"),
    };

    /// <summary>
    /// The literal of a data table: <c>{"columns": ["Name", "Age"], "rows": [["Ali", 30]]}</c>, or an
    /// array of objects (<c>[{"Name": "Ali", "Age": 30}]</c>).
    /// </summary>
    public static DataTableValue Parse(string text)
    {
        switch (JsonData.Parse(text))
        {
            case IList rows:
                return new DataTableValue([], rows.Cast<object?>());
            case IDictionary<string, object?> literal when TryGet(literal, "columns") is IList columnList:
                var columns = columnList.Cast<object?>().Select(column => column as string ?? throw new DslRuntimeException("Data table column names must be text")).ToList();
                if (columns.Distinct(StringComparer.OrdinalIgnoreCase).Count() != columns.Count) throw new DslRuntimeException("Data table column names must be unique");
                var table = new DataTableValue(columns);
                if (TryGet(literal, "rows") is IList rowList)
                {
                    foreach (var row in rowList)
                    {
                        if (row is not IList cells) throw new DslRuntimeException("Each data table row must be an array of cell values");
                        if (cells.Count > columns.Count) throw new DslRuntimeException($"A data table row has {cells.Count} cells but there are only {columns.Count} columns");
                        var record = ValueConverter.NewRecord();
                        for (var i = 0; i < columns.Count; i++) record[columns[i]] = i < cells.Count ? cells[i] : null;
                        table.Add(record);
                    }
                }
                return table;
            default:
                throw new DslRuntimeException("A data table is written as {\"columns\": [...], \"rows\": [[...], ...]} or as an array of objects");
        }
    }

    private static object? TryGet(IDictionary<string, object?> record, string key) =>
        record.FirstOrDefault(pair => pair.Key.Equals(key, StringComparison.OrdinalIgnoreCase)).Value;
}
