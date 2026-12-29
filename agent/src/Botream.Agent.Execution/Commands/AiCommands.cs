using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;
using UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>ai --action:ask|extract|classify</c>: the AI model set up on the server reads the input
/// (<c>--input</c> and/or <c>--file</c>: PDF text, a text file or a picture) and answers with text
/// (ask), a record of the requested fields (extract) or the category (classify). The model is
/// called by the server, so its key never reaches the robot.
/// </summary>
public sealed partial class AiExecutor(IAiClient? ai = null) : ICommandExecutor
{
    /// <summary>Input text sent at most (the server accepts no more).</summary>
    public const int MaxInputChars = 200_000;

    /// <summary>Largest picture sent (base64 grows it by a third; the connection takes 10 MB per message).</summary>
    public const int MaxPictureBytes = 5 * 1024 * 1024;

    private static readonly string[] FieldTypes = ["text", "number", "date", "boolean", "list"];

    private static readonly Dictionary<string, string> PictureTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png", [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".gif"] = "image/gif", [".webp"] = "image/webp",
    };

    private static readonly HashSet<string> TextFiles = new(StringComparer.OrdinalIgnoreCase) { ".txt", ".csv", ".json", ".xml", ".html", ".htm", ".eml", ".md", ".log" };

    [GeneratedRegex("^[A-Za-z_][A-Za-z0-9_]*$")]
    private static partial Regex FieldName();

    public string CommandType => "ai";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (ai is null) throw new CommandNotSupportedException("The ai command needs a connection to the Botream server, which this agent does not have");
        var action = command.Required("action").ToLowerInvariant();
        var prompt = action == "ask" ? command.Text(context, "prompt") : null;
        var fields = action == "extract" ? ParseFields(command.Text(context, "fields")) : [];
        var categories = action == "classify" ? ParseCategories(command.Text(context, "categories")) : [];
        if (action is not ("ask" or "extract" or "classify")) throw new DslRuntimeException($"Unknown --action '{action}'. Use ask, extract or classify");

        var (text, picture, source) = ReadInput(command, context);
        if (action != "ask" && string.IsNullOrWhiteSpace(text) && picture is null) throw new DslRuntimeException($"ai --action:{action} needs --input or --file with something to read");
        var instructions = command.Param("instructions") is null ? null : command.Text(context, "instructions");
        var timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 120));

        AiAnswer answer;
        try
        {
            answer = await ai.AskAsync(new AiRequest(action, prompt, instructions, fields, categories, text, source, picture), timeout, cancellationToken);
        }
        catch (InvalidOperationException exception)
        {
            throw new DslRuntimeException($"AI: {exception.Message}");
        }

        var value = action == "extract" ? TypedRecord(answer.Value, fields) : answer.Value;
        context.Log(ExecutionLogLevel.Info, $"AI {action} answered by {answer.Model}{Describe(action, value)}");
        Web.SetOutput(command, context, value, required: true);
    }

    /// <summary>
    /// `InvoiceNo, Date:date, Total:number, Lines:table(Description, Amount:number)`: names
    /// (identifiers, unique) with an optional type; a table lists its columns (text, number, date, boolean).
    /// </summary>
    internal static List<AiField> ParseFields(string text)
    {
        var fields = new List<AiField>();
        foreach (var part in SplitTopLevel(text))
        {
            var pieces = part.Split(':', 2, StringSplitOptions.TrimEntries);
            var name = pieces[0];
            var type = pieces.Length > 1 ? pieces[1] : "text";
            if (!FieldName().IsMatch(name)) throw new DslRuntimeException($"--fields: '{name}' is not a valid field name (letters, digits and _; e.g. InvoiceNo)");
            if (fields.Any(field => field.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) throw new DslRuntimeException($"--fields: {name} is listed twice");
            var table = TableType().Match(type);
            if (table.Success)
            {
                var columns = new List<AiField>();
                foreach (var columnText in SplitTopLevel(table.Groups[1].Value))
                {
                    var columnPieces = columnText.Split(':', 2, StringSplitOptions.TrimEntries);
                    var columnType = columnPieces.Length > 1 ? columnPieces[1].ToLowerInvariant() : "text";
                    if (!FieldName().IsMatch(columnPieces[0])) throw new DslRuntimeException($"--fields: {name}: '{columnPieces[0]}' is not a valid column name");
                    if (columnType is not ("text" or "number" or "date" or "boolean")) throw new DslRuntimeException($"--fields: {name}: unknown column type '{columnType}'. Use text, number, date or boolean");
                    if (columns.Any(column => column.Name.Equals(columnPieces[0], StringComparison.OrdinalIgnoreCase))) throw new DslRuntimeException($"--fields: {name}: column {columnPieces[0]} is listed twice");
                    columns.Add(new AiField(columnPieces[0], columnType));
                }
                if (columns.Count == 0) throw new DslRuntimeException($"--fields: {name}: a table needs columns, e.g. {name}:table(Description, Amount:number)");
                fields.Add(new AiField(name, "table", columns));
                continue;
            }
            type = type.ToLowerInvariant();
            if (type == "table") throw new DslRuntimeException($"--fields: {name}: a table needs columns, e.g. {name}:table(Description, Amount:number)");
            if (!FieldTypes.Contains(type)) throw new DslRuntimeException($"--fields: unknown type '{type}' for {name}. Use text, number, date, boolean, list or table(...)");
            fields.Add(new AiField(name, type));
        }
        if (fields.Count == 0) throw new DslRuntimeException("--fields lists no field");
        return fields;
    }

    [GeneratedRegex(@"^table\s*\((.*)\)$", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex TableType();

    /// <summary>Parts between commas that are not inside parentheses.</summary>
    private static IEnumerable<string> SplitTopLevel(string text)
    {
        var depth = 0;
        var current = new StringBuilder();
        foreach (var character in text)
        {
            if (character == '(') depth++;
            if (character == ')') depth = Math.Max(0, depth - 1);
            if (character == ',' && depth == 0)
            {
                if (current.ToString().Trim() is { Length: > 0 } part) yield return part;
                current.Clear();
            }
            else
            {
                current.Append(character);
            }
        }
        if (current.ToString().Trim() is { Length: > 0 } last) yield return last;
    }

    internal static List<string> ParseCategories(string text)
    {
        var categories = text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return categories.Count >= 2 ? categories : throw new DslRuntimeException("--categories needs at least two categories, e.g. Invoice, Complaint, Other");
    }

    /// <summary>--input (any value; records and lists as JSON) and --file (PDF text, a text file, or a picture), joined.</summary>
    private static (string? Text, AiPicture? Picture, string? Source) ReadInput(CommandNode command, TaskExecutionContext context)
    {
        var parts = new List<string>();
        if (command.Param("input") is not null)
        {
            var input = ValueConverter.ToText(command.Value(context, "input"));
            if (!string.IsNullOrWhiteSpace(input)) parts.Add(input);
        }
        AiPicture? picture = null;
        string? source = null;
        if (command.Param("file") is not null)
        {
            var path = FileSystem.FullPath(command, context, "file");
            if (!File.Exists(path)) throw new DslRuntimeException($"File not found: {path}");
            source = Path.GetFileName(path);
            var extension = Path.GetExtension(path);
            if (PictureTypes.TryGetValue(extension, out var contentType))
            {
                var bytes = File.ReadAllBytes(path);
                if (bytes.Length > MaxPictureBytes) throw new DslRuntimeException($"{source} is {bytes.Length / 1024 / 1024} MB; pictures up to 5 MB can be sent (resize it or use a JPEG)");
                picture = new AiPicture(contentType, bytes);
            }
            else if (extension.Equals(".pdf", StringComparison.OrdinalIgnoreCase))
            {
                parts.Add(PdfText(path, source));
            }
            else if (TextFiles.Contains(extension))
            {
                parts.Add(File.ReadAllText(path));
            }
            else
            {
                throw new DslRuntimeException($"--file: {extension} files cannot be read by the model. Use a PDF, a text file (.txt, .csv, .json, .xml, .html, .eml) or a picture (.png, .jpg, .gif, .webp)");
            }
        }

        var text = parts.Count == 0 ? null : string.Join(Environment.NewLine + Environment.NewLine, parts);
        if (text is { Length: > MaxInputChars })
        {
            context.Log(ExecutionLogLevel.Warning, $"AI: the input has {text.Length:N0} characters; only the first {MaxInputChars:N0} are sent");
            text = text[..MaxInputChars];
        }
        return (text, picture, source);
    }

    private static string PdfText(string path, string source)
    {
        using var document = PdfExecutor.Open(path, null);
        var text = new StringBuilder();
        foreach (var page in document.GetPages())
        {
            var pageText = ContentOrderTextExtractor.GetText(page).Trim();
            if (pageText.Length > 0) text.AppendLine(pageText).AppendLine();
        }
        return text.Length > 0
            ? text.ToString().Trim()
            : throw new DslRuntimeException($"{source} has no text layer (a scanned document): save the pages as pictures for the model, or read them with ocr first");
    }

    /// <summary>The server's record with date fields as dates (it sends YYYY-MM-DD) and every requested field present.</summary>
    internal static Dictionary<string, object?> TypedRecord(object? answer, IReadOnlyList<AiField> fields)
    {
        var source = answer as IDictionary<string, object?>;
        var record = ValueConverter.NewRecord();
        foreach (var field in fields)
        {
            var value = source is not null && source.TryGetValue(field.Name, out var found) ? found : null;
            if (field.Type == "date" && value is string text && DateTime.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)) value = date;
            // A table becomes a data table with the requested columns (also when it has no rows).
            if (field.Type == "table") value = TypedTable(value, field.Columns ?? []);
            record[field.Name] = value;
        }
        return record;
    }

    private static DataTableValue TypedTable(object? value, IReadOnlyList<AiField> columns)
    {
        var table = new DataTableValue(columns.Select(column => column.Name));
        if (value is not System.Collections.IList rows) return table;
        foreach (var row in rows)
        {
            if (row is IDictionary<string, object?>) table.AddRow(TypedRecord(row, columns));
        }
        return table;
    }

    private static string Describe(string action, object? value) => action switch
    {
        "classify" when value is IDictionary<string, object?> record => $": {ValueConverter.ToText(record.TryGetValue("Label", out var label) ? label : null)}",
        "extract" when value is IDictionary<string, object?> record => $": {record.Count(entry => entry.Value is not null)} of {record.Count} fields found",
        _ => string.Empty,
    };
}
