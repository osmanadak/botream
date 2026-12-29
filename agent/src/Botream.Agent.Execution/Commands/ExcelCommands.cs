using System.Collections;
using System.Globalization;
using ClosedXML.Excel;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>An open workbook, registered in the run under its <c>--session</c> name.</summary>
public sealed class ExcelSession(XLWorkbook workbook, string path, IXLWorksheet sheet, Stream? source) : IDisposable
{
    public const string Kind = "excel";

    public XLWorkbook Workbook { get; } = workbook;

    public string Path { get; set; } = path;

    public IXLWorksheet Sheet { get; set; } = sheet;

    /// <summary>
    /// Writes to <see cref="Path"/>. The file was copied into memory when opened (ClosedXML reads
    /// unchanged parts from that copy), so it is never locked while the session is open.
    /// </summary>
    public void Save() => Workbook.SaveAs(Path);

    public void Dispose()
    {
        Workbook.Dispose();
        source?.Dispose();
    }
}

/// <summary><c>excel --action:... --session:name</c>: .xlsx files through ClosedXML (Excel is not needed).</summary>
public sealed class ExcelExecutor : ICommandExecutor
{
    public string CommandType => "excel";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        var name = command.Text(context, "session");
        if (action == "open")
        {
            var engine = command.Text(context, "engine", "file").Trim().ToLowerInvariant();
            switch (engine)
            {
                case "file":
                    Open(command, context, name);
                    break;
                case "excel":
                    OpenInExcel(command, context, name);
                    break;
                default:
                    throw new DslRuntimeException($"Unknown --engine '{engine}'. Use file (no Excel needed) or excel (Microsoft Excel)");
            }
            return Task.CompletedTask;
        }

        // A workbook opened with --engine:excel is driven through Microsoft Excel.
        var opened = context.GetSession<object>(ExcelSession.Kind, name);
        if (opened is ExcelAppSession excelApp) return excelApp.ExecuteAsync(action, command, context, name, cancellationToken);
        var session = (ExcelSession)opened;
        var sheet = session.Sheet;
        switch (action)
        {
            case "runmacro" or "refreshall" or "exportpdf" or "autofit":
                throw new DslRuntimeException(
                    $"excel --action:{action} needs Microsoft Excel: open the workbook with excel --action:open --engine:excel (session '{name}' was opened with the file engine)");
            case "readcell":
                Web.SetOutput(command, context, Excel.Read(sheet.Cell(Row(command, context), Excel.Column(command, context))), required: true);
                break;
            case "writecell":
                Excel.Write(sheet.Cell(Row(command, context), Excel.Column(command, context)), command.Value(context, "value"));
                break;
            case "writeformula":
            {
                var formula = command.Text(context, "formula").Trim();
                if (formula.Length == 0) throw new DslRuntimeException("--formula is empty");
                sheet.Cell(Row(command, context), Excel.Column(command, context)).FormulaA1 = formula.TrimStart('=');
                break;
            }
            case "find":
                Web.SetOutput(command, context, Find(command, context, sheet), required: true);
                break;
            case "readrow":
                var row = Row(command, context);
                Web.SetOutput(command, context, Enumerable.Range(1, Excel.LastColumn(sheet)).Select(col => Excel.Read(sheet.Cell(row, col))).ToList(), required: true);
                break;
            case "writerow":
                Excel.WriteRow(sheet, Row(command, context), command.Value(context, "data"));
                break;
            case "readcolumn":
                var column = Excel.Column(command, context);
                Web.SetOutput(command, context, Enumerable.Range(1, Excel.LastRow(sheet)).Select(r => Excel.Read(sheet.Cell(r, column))).ToList(), required: true);
                break;
            case "readrange":
                Web.SetOutput(command, context, ReadRange(command, context, sheet), required: true);
                break;
            case "writerange":
                WriteRange(sheet.Cell(command.Text(context, "range")), command.Value(context, "data"), command.Bool(context, "header", true));
                break;
            case "formatcell":
                Format(command, context, sheet.Range(command.Text(context, "range")).Style);
                break;
            case "deleterow":
                sheet.Row(Row(command, context)).Delete();
                break;
            case "insertrow":
                var insertAt = Row(command, context);
                sheet.Row(insertAt).InsertRowsAbove(1);
                if (command.Param("data") is not null) Excel.WriteRow(sheet, insertAt, command.Value(context, "data"));
                break;
            case "getrowcount":
                Web.SetOutput(command, context, (decimal)Excel.LastRow(sheet), required: true);
                break;
            case "getcolumncount":
                Web.SetOutput(command, context, (decimal)Excel.LastColumn(sheet), required: true);
                break;
            case "getsheets":
                Web.SetOutput(command, context, session.Workbook.Worksheets.Select(ws => (object?)ws.Name).ToList(), required: true);
                break;
            case "createsheet":
                var newName = command.Text(context, "sheet");
                if (session.Workbook.Worksheets.Contains(newName)) throw new DslRuntimeException($"Sheet '{newName}' already exists");
                session.Workbook.Worksheets.Add(newName);
                break;
            case "deletesheet":
                var doomed = Excel.Sheet(session.Workbook, command.Text(context, "sheet"));
                if (session.Workbook.Worksheets.Count == 1) throw new DslRuntimeException("A workbook must keep at least one sheet");
                var wasActive = doomed == session.Sheet;
                doomed.Delete();
                if (wasActive) session.Sheet = session.Workbook.Worksheet(1);
                break;
            case "activatesheet":
                session.Sheet = Excel.Sheet(session.Workbook, command.Text(context, "sheet"));
                session.Sheet.SetTabActive();
                break;
            case "save":
                session.Save();
                break;
            case "saveas":
                session.Path = Path.GetFullPath(command.Text(context, "file"));
                session.Save();
                break;
            case "close":
                if (command.Bool(context, "save", false)) session.Save();
                context.CloseSession(ExcelSession.Kind, name);
                break;
            default:
                throw new DslRuntimeException($"Unknown excel action '{command.Param("action")}'");
        }
        return Task.CompletedTask;
    }

    /// <summary><c>open --engine:excel [--visible]</c>: the workbook in Microsoft Excel (see <see cref="ExcelAppSession"/>).</summary>
    private static void OpenInExcel(CommandNode command, TaskExecutionContext context, string name)
    {
        var path = Path.GetFullPath(command.Text(context, "file"));
        var sheetName = command.Param("sheet") is null ? null : command.Text(context, "sheet");
        var session = ExcelAppSession.Open(path, sheetName, command.Bool(context, "create", false), command.Bool(context, "visible", true));
        try
        {
            context.OpenSession(ExcelSession.Kind, name, session);
        }
        catch
        {
            session.Dispose();
            throw;
        }
    }

    private static void Open(CommandNode command, TaskExecutionContext context, string name)
    {
        var path = Path.GetFullPath(command.Text(context, "file"));
        var sheetName = command.Param("sheet") is null ? null : command.Text(context, "sheet");
        XLWorkbook workbook;
        MemoryStream? source = null;
        if (File.Exists(path))
        {
            // Copy through a shared stream so files open in Excel can still be read.
            source = new MemoryStream();
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) file.CopyTo(source);
            source.Position = 0;
            try
            {
                workbook = new XLWorkbook(source);
            }
            catch
            {
                source.Dispose();
                throw;
            }
        }
        else if (command.Bool(context, "create", false))
        {
            workbook = new XLWorkbook();
            workbook.Worksheets.Add(sheetName ?? "Sheet1");
        }
        else
        {
            throw new DslRuntimeException($"Excel file not found: {path}. Use --create:true to create it");
        }

        try
        {
            var sheet = sheetName is null ? workbook.Worksheets.FirstOrDefault(ws => ws.TabActive) ?? workbook.Worksheet(1) : Excel.Sheet(workbook, sheetName);
            context.OpenSession(ExcelSession.Kind, name, new ExcelSession(workbook, path, sheet, source));
        }
        catch
        {
            workbook.Dispose();
            source?.Dispose();
            throw;
        }
    }

    /// <summary>
    /// <c>find --value [--col] [--match:exact|contains]</c>: the cells holding the value (compared as
    /// text, ignoring case), top to bottom, as records with Row, Column, ColumnLetter, Address and Value.
    /// </summary>
    private static List<object?> Find(CommandNode command, TaskExecutionContext context, IXLWorksheet sheet)
    {
        var wanted = command.Text(context, "value");
        var match = command.Text(context, "match", "exact").ToLowerInvariant();
        if (match is not ("exact" or "contains")) throw new DslRuntimeException($"Unknown --match '{match}'. Use exact or contains");
        int? column = command.Param("col") is null ? null : Excel.Column(command, context);

        var found = new List<object?>();
        foreach (var cell in sheet.CellsUsed().OrderBy(cell => cell.Address.RowNumber).ThenBy(cell => cell.Address.ColumnNumber))
        {
            if (column is not null && cell.Address.ColumnNumber != column) continue;
            var value = Excel.Read(cell);
            var text = ValueConverter.ToText(value);
            var matches = match == "exact"
                ? text.Equals(wanted, StringComparison.OrdinalIgnoreCase)
                : text.Contains(wanted, StringComparison.OrdinalIgnoreCase);
            if (!matches) continue;
            var record = ValueConverter.NewRecord();
            record["Row"] = (decimal)cell.Address.RowNumber;
            record["Column"] = (decimal)cell.Address.ColumnNumber;
            record["ColumnLetter"] = cell.Address.ColumnLetter;
            record["Address"] = cell.Address.ToString();
            record["Value"] = value;
            found.Add(record);
        }
        return found;
    }

    private static int Row(CommandNode command, TaskExecutionContext context)
    {
        var row = command.Number(context, "row");
        return row >= 1 && row == Math.Floor(row) ? (int)row : throw new DslRuntimeException($"--row must be a whole number from 1, got {row}");
    }

    /// <summary>
    /// With a header row: a data table (its columns are the first row, also when no rows follow); without:
    /// a list of rows, each a list of values.
    /// </summary>
    private static List<object?> ReadRange(CommandNode command, TaskExecutionContext context, IXLWorksheet sheet)
    {
        var header = command.Bool(context, "header", true);
        var range = command.Param("range") is null ? sheet.RangeUsed() : sheet.Range(command.Text(context, "range"));
        if (range is null) return header ? new DataTableValue() : [];
        var rows = range.Rows().Select(row => row.Cells().Select(Excel.Read).ToList()).ToList();
        if (!header) return rows.Select(row => (object?)row).ToList();
        if (rows.Count == 0) return new DataTableValue();

        var headers = Excel.Headers(rows[0]);
        return new DataTableValue(headers, rows.Skip(1).Select(row => (object?)Excel.ToRecord(headers, row)));
    }

    /// <summary>A data table writes its columns (when <paramref name="header"/>) and rows; records their keys and values (see <see cref="ExcelData.Lines"/>).</summary>
    private static void WriteRange(IXLCell start, object? data, bool header)
    {
        var rowNumber = start.Address.RowNumber;
        var sheet = start.Worksheet;
        foreach (var line in ExcelData.Lines(data, header))
        {
            var col = start.Address.ColumnNumber;
            foreach (var value in line) Excel.Write(sheet.Cell(rowNumber, col++), value);
            rowNumber++;
        }
    }

    private static void Format(CommandNode command, TaskExecutionContext context, IXLStyle style)
    {
        if (command.Param("bold") is not null) style.Font.Bold = command.Bool(context, "bold", false);
        if (command.Param("italic") is not null) style.Font.Italic = command.Bool(context, "italic", false);
        if (command.Param("fontsize") is not null) style.Font.FontSize = (double)command.Number(context, "fontsize");
        if (command.Param("fontcolor") is not null) style.Font.FontColor = Excel.Color(command.Text(context, "fontcolor"));
        if (command.Param("backcolor") is not null) style.Fill.BackgroundColor = Excel.Color(command.Text(context, "backcolor"));
        if (command.Param("numberformat") is not null) style.NumberFormat.Format = command.Text(context, "numberformat");
    }
}

/// <summary>Cell conversion and lookup helpers shared by the excel command and the excelrows loop.</summary>
public static class Excel
{
    public static IXLWorksheet Sheet(XLWorkbook workbook, string name) =>
        workbook.Worksheets.TryGetWorksheet(name, out var sheet)
            ? sheet
            : throw new DslRuntimeException($"Sheet '{name}' not found. Sheets: {string.Join(", ", workbook.Worksheets.Select(ws => ws.Name))}");

    public static int LastRow(IXLWorksheet sheet) => sheet.LastRowUsed()?.RowNumber() ?? 0;

    public static int LastColumn(IXLWorksheet sheet) => sheet.LastColumnUsed()?.ColumnNumber() ?? 0;

    /// <summary><c>--col</c> accepts a letter (<c>B</c>, <c>AA</c>) or a 1-based number.</summary>
    public static int Column(CommandNode command, TaskExecutionContext context)
    {
        var raw = ValueConverter.ToText(command.Value(context, "col")).Trim();
        if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var number) && number >= 1) return number;
        return raw.Length is > 0 and <= 3 && raw.All(char.IsAsciiLetter)
            ? XLHelper.GetColumnNumberFromLetter(raw.ToUpperInvariant())
            : throw new DslRuntimeException($"--col must be a column letter (A, AB) or a number from 1, got '{raw}'");
    }

    /// <summary>Numbers become decimals, dates DateTime, booleans bool; blank cells are null.</summary>
    public static object? Read(IXLCell cell)
    {
        var value = cell.Value;
        return value.Type switch
        {
            XLDataType.Blank => null,
            XLDataType.Number => (decimal)value.GetNumber(),
            XLDataType.Boolean => value.GetBoolean(),
            XLDataType.DateTime => value.GetDateTime(),
            XLDataType.Text => value.GetText(),
            _ => cell.GetFormattedString(),
        };
    }

    /// <summary>
    /// Writes a DSL value. Text that is exactly a number (<c>"42"</c>, <c>"3.5"</c>) is stored as a
    /// number; anything else, such as <c>"007"</c>, stays text.
    /// </summary>
    public static void Write(IXLCell cell, object? value)
    {
        switch (value)
        {
            case null:
                cell.Clear(XLClearOptions.Contents);
                break;
            case bool flag:
                cell.Value = flag;
                break;
            case DateTime date:
                cell.Value = date;
                break;
            case string text when decimal.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var number)
                && number.ToString(CultureInfo.InvariantCulture) == text:
                cell.Value = (double)number;
                break;
            case string text:
                cell.Value = text;
                break;
            default:
                cell.Value = ValueConverter.TryToNumber(value, out var numeric) ? (double)numeric : ValueConverter.ToText(value);
                break;
        }
    }

    /// <summary>A list fills the row from column A; a record writes each value under the header (row 1) with its key.</summary>
    public static void WriteRow(IXLWorksheet sheet, int row, object? data)
    {
        switch (data)
        {
            case IDictionary<string, object?> record:
                var headers = Headers(Enumerable.Range(1, LastColumn(sheet)).Select(col => Read(sheet.Cell(1, col))).ToList());
                foreach (var (key, value) in record)
                {
                    var index = headers.FindIndex(header => header.Equals(key, StringComparison.OrdinalIgnoreCase));
                    if (index < 0) throw new DslRuntimeException($"Column '{key}' not found in the header row");
                    Write(sheet.Cell(row, index + 1), value);
                }
                break;
            case IList list when data is not string:
                for (var i = 0; i < list.Count; i++) Write(sheet.Cell(row, i + 1), list[i]);
                break;
            default:
                throw new DslRuntimeException("--data must be a list or a record");
        }
    }

    /// <summary>Header names; blank or repeated headers become Column3, Name_2, ...</summary>
    public static List<string> Headers(IReadOnlyList<object?> headerRow)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        return headerRow.Select((cell, index) =>
        {
            var name = ValueConverter.ToText(cell).Trim();
            if (name.Length == 0) name = $"Column{index + 1}";
            var unique = name;
            for (var n = 2; !seen.Add(unique); n++) unique = $"{name}_{n}";
            return unique;
        }).ToList();
    }

    public static Dictionary<string, object?> ToRecord(IReadOnlyList<string> headers, IReadOnlyList<object?> values)
    {
        var record = ValueConverter.NewRecord();
        for (var i = 0; i < headers.Count; i++) record[headers[i]] = i < values.Count ? values[i] : null;
        return record;
    }

    /// <summary>
    /// Rows for <c>loop --type:excelrows</c>, read one by one so the body may write to the sheet.
    /// With a header each row is a record (plus <c>RowNumber</c> unless a column has that name);
    /// otherwise a list. Completely empty rows are skipped.
    /// </summary>
    public static IEnumerable<object?> Rows(IXLWorksheet sheet, bool header)
    {
        var lastRow = LastRow(sheet);
        var columns = LastColumn(sheet);
        var headers = header && lastRow > 0 ? Headers(Enumerable.Range(1, columns).Select(col => Read(sheet.Cell(1, col))).ToList()) : null;
        for (var row = header ? 2 : 1; row <= lastRow; row++)
        {
            var values = Enumerable.Range(1, columns).Select(col => Read(sheet.Cell(row, col))).ToList();
            if (values.All(value => value is null)) continue;
            if (headers is null)
            {
                yield return values;
                continue;
            }
            var record = ToRecord(headers, values);
            record.TryAdd("RowNumber", (decimal)row);
            yield return record;
        }
    }

    public static XLColor Color(string hex)
    {
        try
        {
            return XLColor.FromHtml(hex.StartsWith('#') ? hex : "#" + hex);
        }
        catch (Exception exception) when (exception is FormatException or ArgumentException)
        {
            throw new DslRuntimeException($"'{hex}' is not a hex color such as #FF0000");
        }
    }
}
