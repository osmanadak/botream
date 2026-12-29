using System.Text;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>csv --action:read|write</c>: delimited text files to and from data tables. Reading finds
/// the delimiter by itself (<c>, ; tab |</c>) unless one is given; every cell is text.
/// </summary>
public sealed class CsvExecutor : ICommandExecutor
{
    public string CommandType => "csv";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var file = FileSystem.FullPath(command, context, "file");
        var encoding = FileSystem.Encoding(command, context);
        var header = command.Bool(context, "header", true);
        switch (command.Required("action").ToLowerInvariant())
        {
            case "read":
            {
                if (!File.Exists(file)) throw new DslRuntimeException($"CSV file not found: {file}");
                var text = await File.ReadAllTextAsync(file, encoding, cancellationToken);
                var delimiter = Delimiter(command.Text(context, "delimiter", "auto")) ?? CsvText.DetectDelimiter(text);
                Web.SetOutput(command, context, CsvText.ToTable(CsvText.Parse(text, delimiter), header), required: true);
                break;
            }
            case "write":
            {
                var table = DataTableValue.From(command.Value(context, "data") ?? throw new DslRuntimeException("Missing required parameter --data"));
                var delimiter = Delimiter(command.Text(context, "delimiter", ",")) ?? ',';
                var append = command.Bool(context, "append", false) && File.Exists(file) && new FileInfo(file).Length > 0;
                // Appended rows continue the existing file, which already has its header.
                var text = CsvText.Write(table, delimiter, header && !append);
                FileSystem.EnsureParent(file);
                if (append) await File.AppendAllTextAsync(file, text, encoding, cancellationToken);
                else await File.WriteAllTextAsync(file, text, encoding, cancellationToken);
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown csv action '{command.Param("action")}'");
        }
    }

    /// <summary><c>--delimiter</c>: one character, or its name (comma, semicolon, tab, pipe); null for <c>auto</c>.</summary>
    private static char? Delimiter(string value) => value.Trim().ToLowerInvariant() switch
    {
        "auto" => null,
        "comma" => ',',
        "semicolon" => ';',
        "tab" or "\\t" => '\t',
        "pipe" => '|',
        _ when value.Length == 1 => value[0],
        _ => throw new DslRuntimeException($"Invalid --delimiter '{value}'. Use one character, or auto, comma, semicolon, tab or pipe"),
    };
}

/// <summary>CSV text as spreadsheets write it: quoted cells may hold delimiters, quotes (doubled) and line breaks.</summary>
internal static class CsvText
{
    private static readonly char[] Candidates = [',', ';', '\t', '|'];

    /// <summary>The candidate that occurs most often in the first line, outside quotes (comma when none does).</summary>
    public static char DetectDelimiter(string text)
    {
        var counts = new int[Candidates.Length];
        var quoted = false;
        foreach (var character in text)
        {
            if (character == '"') quoted = !quoted;
            else if (!quoted && character is '\n' or '\r') break;
            else if (!quoted && Array.IndexOf(Candidates, character) is >= 0 and var index) counts[index]++;
        }
        var best = 0;
        for (var i = 1; i < counts.Length; i++)
        {
            if (counts[i] > counts[best]) best = i;
        }
        return Candidates[best];
    }

    public static List<List<string>> Parse(string text, char delimiter)
    {
        var rows = new List<List<string>>();
        var row = new List<string>();
        var cell = new StringBuilder();
        var quoted = false;
        var cellWasQuoted = false;

        void EndCell()
        {
            row.Add(cell.ToString());
            cell.Clear();
            cellWasQuoted = false;
        }

        void EndRow()
        {
            EndCell();
            // Empty lines (often the last one) are not rows.
            if (row.Count > 1 || row[0].Length > 0) rows.Add(row);
            row = [];
        }

        for (var i = 0; i < text.Length; i++)
        {
            var character = text[i];
            if (quoted)
            {
                if (character != '"') cell.Append(character);
                else if (i + 1 < text.Length && text[i + 1] == '"')
                {
                    cell.Append('"');
                    i++;
                }
                else quoted = false;
            }
            else if (character == '"' && cell.Length == 0 && !cellWasQuoted)
            {
                quoted = true;
                cellWasQuoted = true;
            }
            else if (character == delimiter) EndCell();
            else if (character == '\r')
            {
                if (i + 1 < text.Length && text[i + 1] == '\n') i++;
                EndRow();
            }
            else if (character == '\n') EndRow();
            else cell.Append(character);
        }
        if (quoted) throw new DslRuntimeException("The CSV file ends inside a quoted cell (a closing \" is missing)");
        if (cell.Length > 0 || row.Count > 0 || cellWasQuoted) EndRow();
        return rows;
    }

    /// <summary>
    /// Rows as a data table. With a header its cells name the columns (empty ones become ColumnN,
    /// repeated ones get _2, _3…); without one the columns are Column1, Column2…
    /// </summary>
    public static DataTableValue ToTable(List<List<string>> rows, bool header)
    {
        var width = rows.Count == 0 ? 0 : rows.Max(row => row.Count);
        var columns = new List<string>(width);
        for (var i = 0; i < width; i++)
        {
            var name = header && i < rows[0].Count ? rows[0][i].Trim() : string.Empty;
            if (name.Length == 0) name = $"Column{i + 1}";
            var unique = name;
            for (var copy = 2; columns.Contains(unique, StringComparer.OrdinalIgnoreCase); copy++) unique = $"{name}_{copy}";
            columns.Add(unique);
        }

        var table = new DataTableValue(columns);
        foreach (var row in rows.Skip(header ? 1 : 0))
        {
            var record = ValueConverter.NewRecord();
            for (var i = 0; i < width; i++) record[columns[i]] = i < row.Count ? row[i] : string.Empty;
            table.Add(record);
        }
        return table;
    }

    public static string Write(DataTableValue table, char delimiter, bool header)
    {
        var text = new StringBuilder();
        void Line(IEnumerable<string> cells) => text.Append(string.Join(delimiter, cells.Select(cell => Quote(cell, delimiter)))).Append("\r\n");

        if (header) Line(table.Columns);
        foreach (var row in table)
        {
            var record = row as IDictionary<string, object?> ?? throw new DslRuntimeException($"A data table row must be a record, got {JsonData.Describe(row)}");
            Line(table.Columns.Select(column => record.TryGetValue(column, out var value) ? ValueConverter.ToText(value) : string.Empty));
        }
        return text.ToString();
    }

    private static string Quote(string cell, char delimiter) =>
        cell.IndexOfAny([delimiter, '"', '\r', '\n']) >= 0 || cell.StartsWith(' ') || cell.EndsWith(' ')
            ? $"\"{cell.Replace("\"", "\"\"")}\""
            : cell;
}
