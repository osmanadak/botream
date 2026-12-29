using System.Collections;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using ClosedXML.Excel;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// A workbook opened with <c>excel --action:open --engine:excel</c>: Microsoft Excel on the agent machine,
/// driven through COM late binding (<c>Type.GetTypeFromProgID("Excel.Application")</c> and
/// <c>dynamic</c>, so no Office interop assembly is needed). The actions of the file engine behave the
/// same; <c>runmacro</c>, <c>refreshall</c>, <c>exportpdf</c> and <c>autofit</c> exist only here.
/// </summary>
/// <remarks>
/// Every session starts its own Excel with alerts off. <see cref="Dispose"/> (close, the end of the
/// task, a failure) closes the workbook without saving, quits Excel and releases the COM objects; if
/// that Excel process is still running after a few seconds it is ended, but only when this session
/// started it.
/// </remarks>
public sealed class ExcelAppSession : IDisposable
{
    private const string ProgId = "Excel.Application";
    // Excel constants (late binding has no enums).
    private const int XlFormulas = -4123;
    private const int XlPart = 2;
    private const int XlByRows = 1;
    private const int XlByColumns = 2;
    private const int XlPrevious = 2;
    private const int XlTypePdf = 0;

    private dynamic? _app;
    private dynamic? _workbook;
    private readonly int _processId;
    private readonly bool _startedProcess;
    private bool _isNew;
    private bool _disposed;

    private ExcelAppSession(dynamic app, string path, int processId, bool startedProcess)
    {
        _app = app;
        Path = path;
        _processId = processId;
        _startedProcess = startedProcess;
    }

    /// <summary>True when Microsoft Excel is installed (registered for automation) on this machine.</summary>
    public static bool IsExcelInstalled => Type.GetTypeFromProgID(ProgId) is not null;

    /// <summary>The workbook's file (where <c>save</c> writes).</summary>
    public string Path { get; private set; }

    /// <summary>The id of the Excel process this session drives (0 when unknown).</summary>
    public int ProcessId => _processId;

    private dynamic App => _app ?? throw new ObjectDisposedException(nameof(ExcelAppSession));

    private dynamic Workbook => _workbook ?? throw new ObjectDisposedException(nameof(ExcelAppSession));

    /// <summary>The active sheet of the session (the one cell actions use).</summary>
    public dynamic Sheet { get; private set; } = null!;

    /// <summary>Starts Excel and opens (or, with <paramref name="create"/>, creates) the workbook.</summary>
    public static ExcelAppSession Open(string path, string? sheetName, bool create, bool visible)
    {
        var type = Type.GetTypeFromProgID(ProgId)
            ?? throw new DslRuntimeException("Microsoft Excel is not installed on this agent machine. Install Excel, or open the workbook with --engine:file (reads and writes .xlsx files without Excel)");
        var exists = File.Exists(path);
        if (!exists && !create) throw new DslRuntimeException($"Excel file not found: {path}. Use --create:true to create it");

        var before = ExcelProcessIds();
        dynamic app;
        try
        {
            app = Activator.CreateInstance(type) ?? throw new DslRuntimeException("Microsoft Excel could not be started");
        }
        catch (COMException exception)
        {
            throw new DslRuntimeException($"Microsoft Excel could not be started: {exception.Message}");
        }
        var processId = ProcessIdOf((object)app);
        var session = new ExcelAppSession((object)app, path, processId, processId != 0 && !before.Contains(processId));
        try
        {
            Retry(() =>
            {
                app.DisplayAlerts = false;
                app.AskToUpdateLinks = false;
                app.Visible = visible;
            });
            dynamic workbooks = app.Workbooks;
            if (exists)
            {
                // UpdateLinks: 0 (do not ask), ReadOnly: false.
                session._workbook = Retry(() => workbooks.Open(path, 0, false));
            }
            else
            {
                session._workbook = Retry(() => workbooks.Add());
                session._isNew = true;
                if (sheetName is not null) session._workbook.Worksheets[1].Name = sheetName;
            }
            session.Sheet = sheetName is null ? session._workbook.ActiveSheet : session.FindSheet(sheetName);
            session.Sheet.Activate();
            return session;
        }
        catch (Exception exception)
        {
            session.Dispose();
            throw exception is DslRuntimeException ? exception : new DslRuntimeException($"Excel could not open {path}: {Message(exception)}");
        }
    }

    // ─── Actions ─────────────────────────────────────────────────────────

    /// <summary>Runs one <c>excel</c> action on this workbook.</summary>
    public async Task ExecuteAsync(string action, CommandNode command, TaskExecutionContext context, string name, CancellationToken cancellationToken)
    {
        try
        {
            if (action == "refreshall")
            {
                await RefreshAllAsync(cancellationToken);
                return;
            }
            // A call Excel rejects because it is busy did not run, so the action is tried again.
            Retry(() => Execute(action, command, context, name));
        }
        catch (Exception exception) when (exception is COMException or TargetInvocationException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            throw new DslRuntimeException($"Excel: {Message(exception)}");
        }
    }

    private void Execute(string action, CommandNode command, TaskExecutionContext context, string name)
    {
        switch (action)
        {
            case "readcell":
                Web.SetOutput(command, context, FromExcel((object?)Cell(command, context).Value), required: true);
                break;
            case "writecell":
                Cell(command, context).Value = ToExcel(command.Value(context, "value"));
                break;
            case "writeformula":
            {
                var formula = command.Text(context, "formula").Trim();
                if (formula.Length == 0) throw new DslRuntimeException("--formula is empty");
                Cell(command, context).Formula = "=" + formula.TrimStart('=');
                break;
            }
            case "find":
                Web.SetOutput(command, context, Find(command, context), required: true);
                break;
            case "readrow":
            {
                var row = Row(command, context);
                var last = LastColumn();
                Web.SetOutput(command, context, last == 0 ? new List<object?>() : Values((object)Range(row, 1, row, last))[0], required: true);
                break;
            }
            case "writerow":
                WriteRow(Row(command, context), command.Value(context, "data"));
                break;
            case "readcolumn":
            {
                var column = Excel.Column(command, context);
                var last = LastRow();
                Web.SetOutput(command, context, last == 0 ? new List<object?>() : Values((object)Range(1, column, last, column)).Select(row => row[0]).ToList(), required: true);
                break;
            }
            case "readrange":
                Web.SetOutput(command, context, ReadRange(command, context), required: true);
                break;
            case "writerange":
                WriteRange(command.Text(context, "range"), command.Value(context, "data"), command.Bool(context, "header", true));
                break;
            case "formatcell":
                Format(command, context, (object)Sheet.Range[command.Text(context, "range")]);
                break;
            case "deleterow":
                Sheet.Rows[Row(command, context)].Delete();
                break;
            case "insertrow":
            {
                var at = Row(command, context);
                Sheet.Rows[at].Insert();
                if (command.Param("data") is not null) WriteRow(at, command.Value(context, "data"));
                break;
            }
            case "getrowcount":
                Web.SetOutput(command, context, (decimal)LastRow(), required: true);
                break;
            case "getcolumncount":
                Web.SetOutput(command, context, (decimal)LastColumn(), required: true);
                break;
            case "getsheets":
                Web.SetOutput(command, context, SheetNames().Select(sheet => (object?)sheet).ToList(), required: true);
                break;
            case "createsheet":
            {
                var newName = command.Text(context, "sheet");
                if (SheetNames().Contains(newName, StringComparer.OrdinalIgnoreCase)) throw new DslRuntimeException($"Sheet '{newName}' already exists");
                dynamic sheets = Workbook.Worksheets;
                dynamic added = sheets.Add(After: sheets[sheets.Count]);
                added.Name = newName;
                // Adding activates the new sheet; the session keeps working on its sheet, as with the file engine.
                Sheet.Activate();
                break;
            }
            case "deletesheet":
            {
                var doomed = FindSheet(command.Text(context, "sheet"));
                if ((int)Workbook.Worksheets.Count == 1) throw new DslRuntimeException("A workbook must keep at least one sheet");
                var wasActive = ((string)doomed.Name).Equals((string)Sheet.Name, StringComparison.OrdinalIgnoreCase);
                doomed.Delete();
                if (wasActive)
                {
                    Sheet = Workbook.Worksheets[1];
                    Sheet.Activate();
                }
                break;
            }
            case "activatesheet":
                Sheet = FindSheet(command.Text(context, "sheet"));
                Sheet.Activate();
                break;
            case "save":
                Save();
                break;
            case "saveas":
                SaveAs(System.IO.Path.GetFullPath(command.Text(context, "file")));
                break;
            case "close":
                if (command.Bool(context, "save", false)) Save();
                context.CloseSession(ExcelSession.Kind, name);
                break;
            case "runmacro":
                Web.SetOutput(command, context, RunMacro(command.Text(context, "macro"), command.Param("args") is null ? null : command.Value(context, "args")));
                break;
            case "exportpdf":
                ExportPdf(System.IO.Path.GetFullPath(command.Text(context, "file")), command.Text(context, "scope", "sheet"));
                break;
            case "autofit":
            {
                dynamic range = command.Param("range") is null ? Sheet.UsedRange : Sheet.Range[command.Text(context, "range")];
                range.Columns.AutoFit();
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown excel action '{command.Param("action")}'");
        }
    }

    private dynamic Cell(CommandNode command, TaskExecutionContext context) => Sheet.Cells[Row(command, context), Excel.Column(command, context)];

    private dynamic Range(int fromRow, int fromColumn, int toRow, int toColumn) => Sheet.Range[Sheet.Cells[fromRow, fromColumn], Sheet.Cells[toRow, toColumn]];

    private static int Row(CommandNode command, TaskExecutionContext context)
    {
        var row = command.Number(context, "row");
        return row >= 1 && row == Math.Floor(row) ? (int)row : throw new DslRuntimeException($"--row must be a whole number from 1, got {row}");
    }

    /// <summary>The last row (or column) holding a value or formula; 0 for an empty sheet.</summary>
    private int LastUsed(int searchOrder)
    {
        dynamic? found = Sheet.Cells.Find(What: "*", LookIn: XlFormulas, LookAt: XlPart, SearchOrder: searchOrder, SearchDirection: XlPrevious);
        if ((object?)found is null) return 0;
        return searchOrder == XlByRows ? (int)found.Row : (int)found.Column;
    }

    public int LastRow() => LastUsed(XlByRows);

    public int LastColumn() => LastUsed(XlByColumns);

    /// <summary>The values of a range as rows (a single cell is one row of one value).</summary>
    private static List<List<object?>> Values(object rangeObject)
    {
        dynamic range = rangeObject;
        object? raw = range.Value;
        if (raw is not object[,] cells) return [[FromExcel(raw)]];
        var rows = new List<List<object?>>();
        for (var r = cells.GetLowerBound(0); r <= cells.GetUpperBound(0); r++)
        {
            var row = new List<object?>();
            for (var c = cells.GetLowerBound(1); c <= cells.GetUpperBound(1); c++) row.Add(FromExcel(cells[r, c]));
            rows.Add(row);
        }
        return rows;
    }

    private List<string> SheetNames()
    {
        dynamic sheets = Workbook.Worksheets;
        var names = new List<string>();
        for (var i = 1; i <= (int)sheets.Count; i++) names.Add((string)sheets[i].Name);
        return names;
    }

    private dynamic FindSheet(string name)
    {
        var names = SheetNames();
        var index = names.FindIndex(sheet => sheet.Equals(name, StringComparison.OrdinalIgnoreCase));
        return index >= 0
            ? Workbook.Worksheets[index + 1]
            : throw new DslRuntimeException($"Sheet '{name}' not found. Sheets: {string.Join(", ", names)}");
    }

    /// <summary>The used cells from A1 as rows (empty when the sheet is empty).</summary>
    private List<List<object?>> UsedValues()
    {
        var lastRow = LastRow();
        var lastColumn = LastColumn();
        return lastRow == 0 || lastColumn == 0 ? [] : Values((object)Range(1, 1, lastRow, lastColumn));
    }

    private object ReadRange(CommandNode command, TaskExecutionContext context)
    {
        var rows = command.Param("range") is null ? TrimmedUsedValues() : Values((object)Sheet.Range[command.Text(context, "range")]);
        if (!command.Bool(context, "header", true)) return rows.Select(row => (object?)row).ToList();
        if (rows.Count == 0) return new DataTableValue();
        var headers = Excel.Headers(rows[0]);
        return new DataTableValue(headers, rows.Skip(1).Select(row => (object?)Excel.ToRecord(headers, row)));
    }

    /// <summary>The used range as ClosedXML gives it: from the first used row and column.</summary>
    private List<List<object?>> TrimmedUsedValues()
    {
        var rows = UsedValues();
        while (rows.Count > 0 && rows[0].All(value => value is null)) rows.RemoveAt(0);
        if (rows.Count == 0) return rows;
        var skip = Enumerable.Range(0, rows[0].Count).TakeWhile(column => rows.All(row => row[column] is null)).Count();
        return skip == 0 ? rows : rows.Select(row => row.Skip(skip).ToList()).ToList();
    }

    /// <summary>A data table writes its columns (with <paramref name="header"/>) then its rows; records their keys and values; lists their items.</summary>
    private void WriteRange(string start, object? data, bool header)
    {
        var lines = ExcelData.Lines(data, header);
        if (lines.Count == 0) return;
        var width = lines.Max(line => line.Count);
        if (width == 0) return;
        var cells = new object?[lines.Count, width];
        for (var r = 0; r < lines.Count; r++)
        {
            for (var c = 0; c < width; c++) cells[r, c] = c < lines[r].Count ? ToExcel(lines[r][c]) : null;
        }
        dynamic first = Sheet.Range[start];
        int row = first.Row;
        int column = first.Column;
        Range(row, column, row + lines.Count - 1, column + width - 1).Value = cells;
    }

    private void WriteRow(int row, object? data)
    {
        switch (data)
        {
            case IDictionary<string, object?> record:
                var lastColumn = LastColumn();
                var headers = Excel.Headers(lastColumn == 0 ? [] : Values((object)Range(1, 1, 1, lastColumn))[0]);
                foreach (var (key, value) in record)
                {
                    var index = headers.FindIndex(header => header.Equals(key, StringComparison.OrdinalIgnoreCase));
                    if (index < 0) throw new DslRuntimeException($"Column '{key}' not found in the header row");
                    Sheet.Cells[row, index + 1].Value = ToExcel(value);
                }
                break;
            case IList list when data is not string:
                if (list.Count == 0) return;
                var cells = new object?[1, list.Count];
                for (var i = 0; i < list.Count; i++) cells[0, i] = ToExcel(list[i]);
                Range(row, 1, row, list.Count).Value = cells;
                break;
            default:
                throw new DslRuntimeException("--data must be a list or a record");
        }
    }

    private List<object?> Find(CommandNode command, TaskExecutionContext context)
    {
        var wanted = command.Text(context, "value");
        var match = command.Text(context, "match", "exact").ToLowerInvariant();
        if (match is not ("exact" or "contains")) throw new DslRuntimeException($"Unknown --match '{match}'. Use exact or contains");
        int? onlyColumn = command.Param("col") is null ? null : Excel.Column(command, context);

        var found = new List<object?>();
        var rows = UsedValues();
        for (var r = 0; r < rows.Count; r++)
        {
            for (var c = 0; c < rows[r].Count; c++)
            {
                var value = rows[r][c];
                if (value is null || (onlyColumn is not null && c + 1 != onlyColumn)) continue;
                var text = ValueConverter.ToText(value);
                var matches = match == "exact" ? text.Equals(wanted, StringComparison.OrdinalIgnoreCase) : text.Contains(wanted, StringComparison.OrdinalIgnoreCase);
                if (!matches) continue;
                var letter = XLHelper.GetColumnLetterFromNumber(c + 1);
                var record = ValueConverter.NewRecord();
                record["Row"] = (decimal)(r + 1);
                record["Column"] = (decimal)(c + 1);
                record["ColumnLetter"] = letter;
                record["Address"] = $"{letter}{r + 1}";
                record["Value"] = value;
                found.Add(record);
            }
        }
        return found;
    }

    private static void Format(CommandNode command, TaskExecutionContext context, object rangeObject)
    {
        dynamic range = rangeObject;
        if (command.Param("bold") is not null) range.Font.Bold = command.Bool(context, "bold", false);
        if (command.Param("italic") is not null) range.Font.Italic = command.Bool(context, "italic", false);
        if (command.Param("fontsize") is not null) range.Font.Size = (double)command.Number(context, "fontsize");
        if (command.Param("fontcolor") is not null) range.Font.Color = Bgr(command.Text(context, "fontcolor"));
        if (command.Param("backcolor") is not null) range.Interior.Color = Bgr(command.Text(context, "backcolor"));
        if (command.Param("numberformat") is not null) range.NumberFormat = command.Text(context, "numberformat");
    }

    /// <summary>A color as Excel wants it (red + green·256 + blue·65536), from the same texts the file engine takes.</summary>
    private static int Bgr(string text)
    {
        var color = Excel.Color(text).Color;
        return color.R | (color.G << 8) | (color.B << 16);
    }

    private void Save()
    {
        if (_isNew)
        {
            SaveAs(Path);
            return;
        }
        if ((bool)Workbook.ReadOnly) throw new DslRuntimeException($"{Path} is open read-only (another program may be using it); use saveas to write another file");
        Workbook.Save();
    }

    private void SaveAs(string path)
    {
        var folder = System.IO.Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
        var format = System.IO.Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".xlsm" => 52,
            ".xlsb" => 50,
            ".xls" => 56,
            ".csv" => 6,
            _ => 51,
        };
        Workbook.SaveAs(path, format);
        Path = path;
        _isNew = false;
    }

    /// <summary><c>runmacro --macro [--args]</c>: a macro of this workbook (unless the name says <c>Book!Macro</c>); what a Function returns.</summary>
    private object? RunMacro(string macro, object? args)
    {
        var trimmed = macro.Trim();
        if (trimmed.Length == 0) throw new DslRuntimeException("--macro is empty");
        var qualified = trimmed.Contains('!') ? trimmed : $"'{((string)Workbook.Name).Replace("'", "''")}'!{trimmed}";
        var values = args switch
        {
            null => [],
            IList list when args is not string => list.Cast<object?>().ToList(),
            _ => ValueConverter.ToText(args).Split(',').Select(arg => (object?)arg.Trim()).ToList(),
        };
        if (values.Count > 30) throw new DslRuntimeException("A macro takes at most 30 values in --args");
        object app = App;
        try
        {
            var result = app.GetType().InvokeMember("Run", BindingFlags.InvokeMethod, null, app, [qualified, .. values.Select(ToExcel)], CultureInfo.InvariantCulture);
            return FromExcel(result);
        }
        catch (TargetInvocationException exception) when (exception.InnerException is COMException inner)
        {
            throw new DslRuntimeException($"The macro {trimmed} failed: {inner.Message}");
        }
    }

    /// <summary>Refreshes every connection, query and pivot table and waits until Excel has finished (also background queries).</summary>
    private async Task RefreshAllAsync(CancellationToken cancellationToken)
    {
        Retry(() => Workbook.RefreshAll());
        Retry(() => App.CalculateUntilAsyncQueriesDone());
        var deadline = DateTime.UtcNow.AddMinutes(30);
        while (IsRefreshing())
        {
            if (DateTime.UtcNow > deadline) throw new DslRuntimeException("The data of the workbook was still refreshing after 30 minutes");
            await Task.Delay(500, cancellationToken);
        }
    }

    private bool IsRefreshing()
    {
        try
        {
            dynamic connections = Workbook.Connections;
            for (var i = 1; i <= (int)connections.Count; i++)
            {
                dynamic connection = connections[i];
                // 1: OLE DB (Power Query too), 2: ODBC.
                var type = (int)connection.Type;
                if (type == 1 && (bool)connection.OLEDBConnection.Refreshing) return true;
                if (type == 2 && (bool)connection.ODBCConnection.Refreshing) return true;
            }
        }
        catch (Exception exception) when (exception is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            // A connection kind without Refreshing: nothing to wait for.
        }
        return false;
    }

    private void ExportPdf(string file, string scope)
    {
        var folder = System.IO.Path.GetDirectoryName(file);
        if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
        switch (scope.Trim().ToLowerInvariant())
        {
            case "sheet":
                Sheet.ExportAsFixedFormat(XlTypePdf, file);
                break;
            case "workbook":
                Workbook.ExportAsFixedFormat(XlTypePdf, file);
                break;
            default:
                throw new DslRuntimeException($"Unknown --scope '{scope}'. Use sheet or workbook");
        }
    }

    /// <summary>Rows for <c>loop --type:excelrows</c>, as <see cref="Excel.Rows"/> gives them for the file engine.</summary>
    public IEnumerable<object?> Rows(string? sheetName, bool header)
    {
        var previous = Sheet;
        if (sheetName is not null) Sheet = FindSheet(sheetName);
        List<List<object?>> rows;
        try
        {
            rows = UsedValues();
        }
        finally
        {
            Sheet = previous;
        }
        var headers = header && rows.Count > 0 ? Excel.Headers(rows[0]) : null;
        for (var r = header ? 1 : 0; r < rows.Count; r++)
        {
            if (rows[r].All(value => value is null)) continue;
            if (headers is null)
            {
                yield return rows[r];
                continue;
            }
            var record = Excel.ToRecord(headers, rows[r]);
            record.TryAdd("RowNumber", (decimal)(r + 1));
            yield return record;
        }
    }

    // ─── Values ──────────────────────────────────────────────────────────

    /// <summary>Excel → DSL: numbers become decimals, dates stay dates, error values their text (#N/A), empty cells null.</summary>
    internal static object? FromExcel(object? value) => value switch
    {
        null => null,
        double number when double.IsFinite(number) && Math.Abs(number) < 7.9e28 => (decimal)number,
        double number => number.ToString(CultureInfo.InvariantCulture),
        decimal number => number,
        int code => ErrorText(code),
        bool or DateTime or string => value,
        _ => ValueConverter.ToText(value),
    };

    private static string ErrorText(int code) => code switch
    {
        -2146826281 => "#DIV/0!",
        -2146826246 => "#N/A",
        -2146826259 => "#NAME?",
        -2146826288 => "#NULL!",
        -2146826252 => "#NUM!",
        -2146826265 => "#REF!",
        -2146826273 => "#VALUE!",
        _ => code.ToString(CultureInfo.InvariantCulture),
    };

    /// <summary>
    /// DSL → Excel, as the file engine writes: text that is exactly a number becomes a number; other text
    /// stays text (an apostrophe keeps Excel from turning <c>007</c>, <c>1/2</c> or <c>=x</c> into something else).
    /// </summary>
    internal static object? ToExcel(object? value) => value switch
    {
        null => null,
        bool or DateTime => value,
        decimal number => (double)number,
        int or long or double or float => Convert.ToDouble(value, CultureInfo.InvariantCulture),
        string text when decimal.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var number)
            && number.ToString(CultureInfo.InvariantCulture) == text => (double)number,
        string text when text.Length > 0 && (char.IsDigit(text[0]) || "=+-@.'(#".Contains(text[0])) => "'" + text,
        string text => text,
        _ => ValueConverter.ToText(value),
    };

    // ─── COM plumbing ────────────────────────────────────────────────────

    private const int RpcCallRejected = unchecked((int)0x80010001);
    private const int RpcServerCallRetryLater = unchecked((int)0x8001010A);

    /// <summary>Repeats a call Excel rejected because it was busy (e.g. a dialog or a recalculation), for up to 30 s.</summary>
    private static T Retry<T>(Func<T> call)
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (true)
        {
            try
            {
                return call();
            }
            catch (COMException exception) when ((exception.HResult == RpcCallRejected || exception.HResult == RpcServerCallRetryLater) && DateTime.UtcNow < deadline)
            {
                Thread.Sleep(200);
            }
        }
    }

    private static void Retry(Action call) => Retry(() =>
    {
        call();
        return true;
    });

    private static string Message(Exception exception) => exception switch
    {
        TargetInvocationException { InnerException: { } inner } => inner.Message,
        _ => exception.Message,
    };

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    private static int ProcessIdOf(object application)
    {
        try
        {
            dynamic app = application;
            int window = app.Hwnd;
            GetWindowThreadProcessId(new IntPtr(window), out var processId);
            return (int)processId;
        }
        catch (Exception exception) when (exception is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            return 0;
        }
    }

    private static HashSet<int> ExcelProcessIds()
    {
        var processes = Process.GetProcessesByName("EXCEL");
        try
        {
            return processes.Select(process => process.Id).ToHashSet();
        }
        finally
        {
            foreach (var process in processes) process.Dispose();
        }
    }

    /// <summary>Closes the workbook without saving, quits Excel and releases it; ends the process as a last resort when this session started it.</summary>
    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try
        {
            _workbook?.Close(false);
        }
        catch (Exception exception) when (exception is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException or InvalidComObjectException)
        {
            // Already closed (e.g. by the user): quitting is what matters.
        }
        try
        {
            _app?.Quit();
        }
        catch (Exception exception) when (exception is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException or InvalidComObjectException)
        {
            // Excel is gone already.
        }
        Release((object?)Sheet);
        Release((object?)_workbook);
        Release((object?)_app);
        Sheet = null!;
        _workbook = null;
        _app = null;
        // Implicit COM objects (ranges, fonts…) are released by the garbage collector.
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
        GC.WaitForPendingFinalizers();
        EndProcessIfStillRunning();
    }

    private static void Release(object? comObject)
    {
        try
        {
            if (comObject is not null && Marshal.IsComObject(comObject)) Marshal.FinalReleaseComObject(comObject);
        }
        catch (ArgumentException)
        {
            // Not a COM object any more.
        }
    }

    private void EndProcessIfStillRunning()
    {
        if (!_startedProcess || _processId == 0) return;
        try
        {
            using var process = Process.GetProcessById(_processId);
            if (!process.ProcessName.Equals("EXCEL", StringComparison.OrdinalIgnoreCase)) return;
            if (!process.WaitForExit(5000)) process.Kill();
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            // Exited already, or cannot be ended: nothing more to do.
        }
    }
}

/// <summary>What <c>excel --action:writerange</c> writes, row by row, for both engines.</summary>
internal static class ExcelData
{
    /// <summary>
    /// A data table: its columns (with <paramref name="header"/>, also when it has no rows) then each row's
    /// values in column order. A list of records: the first record's keys, then each record's values.
    /// A list of lists: the lists. Anything else in the list: one value per row.
    /// </summary>
    public static List<List<object?>> Lines(object? data, bool header)
    {
        if (data is DataTableValue table)
        {
            var columns = table.Columns;
            var lines = new List<List<object?>>();
            if (header && columns.Count > 0) lines.Add(columns.Select(column => (object?)column).ToList());
            lines.AddRange(table.Select(row => columns.Select(column => DataTableOperations.Cell(row, column)).ToList()));
            return lines;
        }
        if (data is not IList rows || data is string) throw new DslRuntimeException("--data must be a data table or a list (of records, lists or values)");
        var result = new List<List<object?>>();
        if (header && rows.Count > 0 && rows[0] is IDictionary<string, object?> first) result.Add(first.Keys.Select(key => (object?)key).ToList());
        foreach (var row in rows)
        {
            result.Add(row switch
            {
                IDictionary<string, object?> record => record.Values.ToList(),
                IList list when row is not string => list.Cast<object?>().ToList(),
                _ => [row],
            });
        }
        return result;
    }
}
