using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text.RegularExpressions;
using Microsoft.Win32;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Desktop.Sap;

/// <summary>
/// SAP GUI for Windows through SAP GUI Scripting (COM, late bound: no SAP library is shipped).
/// Scripting must be allowed on the SAP server (RZ11 sapgui/user_scripting = TRUE) and in the SAP
/// GUI options (Accessibility &amp; Scripting → Scripting → Enable scripting, without the notifications).
/// </summary>
public sealed class SapGuiScripting : ISapGui
{
    public async Task<ISapSession> LogonAsync(SapLogon logon, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var application = await ApplicationAsync(startLogonPad: true, timeout, cancellationToken);
        dynamic connection;
        try
        {
            connection = application.OpenConnection(logon.Connection, true);
        }
        catch (COMException exception)
        {
            throw new InvalidOperationException($"SAP Logon could not open the connection '{logon.Connection}' (use its description as SAP Logon shows it): {Clean(exception.Message)}", exception);
        }
        var session = new SapSession(connection.Children(0), connection);
        try
        {
            session.Logon(logon);
        }
        catch
        {
            session.Dispose();
            throw;
        }
        return session;
    }

    public ISapSession Attach(string? connection, int index)
    {
        var application = Application(startLogonPad: false) ?? throw new InvalidOperationException("SAP GUI is not running on this machine (start SAP Logon and sign in, or use sap --action:logon)");
        var pattern = connection is null ? null : new Regex("^" + Regex.Escape(connection).Replace("\\*", ".*").Replace("\\?", ".") + "$", RegexOptions.IgnoreCase);
        var connections = (int)application.Children.Count;
        for (var i = 0; i < connections; i++)
        {
            dynamic candidate = application.Children(i);
            if (pattern is not null && !pattern.IsMatch((string)candidate.Description)) continue;
            var sessions = (int)candidate.Children.Count;
            if (index >= sessions) throw new InvalidOperationException($"The connection '{candidate.Description}' has {sessions} session(s); there is no session {index + 1}");
            return new SapSession(candidate.Children(index), null);
        }
        throw new InvalidOperationException(connection is null ? "No SAP connection is open" : $"No open SAP connection matches '{connection}'");
    }

    public SapElement? ElementAt(int x, int y)
    {
        var application = Application(startLogonPad: false);
        if (application is null) return null;
        for (var c = 0; c < (int)application.Children.Count; c++)
        {
            dynamic connection = application.Children(c);
            for (var s = 0; s < (int)connection.Children.Count; s++)
            {
                dynamic session = connection.Children(s);
                try
                {
                    dynamic found = session.FindByPosition(x, y, false);
                    if (found is null) continue;
                    for (var i = 0; i < (int)found.Count; i++)
                    {
                        if (found.ElementAt(i) is string path && path.Contains("wnd[", StringComparison.Ordinal))
                        {
                            var id = path[path.IndexOf("wnd[", StringComparison.Ordinal)..];
                            dynamic component = session.FindById(id, false);
                            return new SapElement(id, component is null ? string.Empty : (string)component.Type, component is null ? string.Empty : SafeText(component));
                        }
                    }
                }
                catch (COMException)
                {
                    // Not in this session's windows.
                }
            }
        }
        return null;
    }

    private static string SafeText(dynamic component)
    {
        try
        {
            return (string)component.Text;
        }
        catch (Exception exception) when (exception is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            return string.Empty;
        }
    }

    private static async Task<dynamic> ApplicationAsync(bool startLogonPad, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var application = Application(startLogonPad: false);
        if (application is not null) return application;
        if (!startLogonPad) throw new InvalidOperationException("SAP GUI is not running on this machine");
        var logonPad = LogonPadPath() ?? throw new InvalidOperationException("SAP Logon (saplogon.exe) is not installed on this machine");
        Process.Start(new ProcessStartInfo(logonPad) { UseShellExecute = true });
        var until = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < until)
        {
            await Task.Delay(500, cancellationToken);
            application = Application(startLogonPad: false);
            if (application is not null) return application;
        }
        throw new TimeoutException($"SAP Logon did not start within {timeout.TotalSeconds:0} s");
    }

    /// <summary>The scripting engine of the running SAP GUI, or null.</summary>
    private static dynamic? Application(bool startLogonPad)
    {
        _ = startLogonPad;
        var rot = RotEntry("SAPGUI");
        if (rot is null) return null;
        try
        {
            return ((dynamic)rot).GetScriptingEngine;
        }
        catch (COMException exception)
        {
            throw new InvalidOperationException($"SAP GUI scripting is switched off on this machine (SAP GUI Options → Accessibility & Scripting → Scripting → Enable scripting): {Clean(exception.Message)}", exception);
        }
    }

    /// <summary>The object SAP Logon registers in the running object table (what VBScript's GetObject("SAPGUI") finds).</summary>
    private static object? RotEntry(string name)
    {
        if (GetRunningObjectTable(0, out var table) != 0) return null;
        table.EnumRunning(out var monikers);
        var found = new IMoniker[1];
        CreateBindCtx(0, out var context);
        try
        {
            while (monikers.Next(1, found, IntPtr.Zero) == 0)
            {
                found[0].GetDisplayName(context, null, out var displayName);
                if (displayName is not null && displayName.Trim('!').Equals(name, StringComparison.OrdinalIgnoreCase))
                {
                    table.GetObject(found[0], out var entry);
                    return entry;
                }
            }
        }
        finally
        {
            Marshal.ReleaseComObject(monikers);
            Marshal.ReleaseComObject(context);
        }
        return null;
    }

    private static string? LogonPadPath()
    {
        foreach (var key in new[] { @"SOFTWARE\WOW6432Node\SAP\SAP Shared", @"SOFTWARE\SAP\SAP Shared" })
        {
            using var shared = Registry.LocalMachine.OpenSubKey(key);
            if (shared?.GetValue("SAPsysdir") is string folder && File.Exists(Path.Combine(folder, "saplogon.exe"))) return Path.Combine(folder, "saplogon.exe");
        }
        foreach (var root in new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) })
        {
            var path = Path.Combine(root, "SAP", "FrontEnd", "SAPgui", "saplogon.exe");
            if (File.Exists(path)) return path;
        }
        return null;
    }

    /// <summary>COM messages end with a period and sometimes carry a code; keep the words.</summary>
    internal static string Clean(string message) => message.Trim().TrimEnd('.');

    [DllImport("ole32.dll")]
    private static extern int GetRunningObjectTable(int reserved, out IRunningObjectTable table);

    [DllImport("ole32.dll")]
    private static extern int CreateBindCtx(int reserved, out IBindCtx context);
}

/// <summary>One SAP session: its components by id.</summary>
internal sealed class SapSession(dynamic session, dynamic? ownedConnection) : ISapSession
{
    private readonly dynamic _session = session;
    private dynamic? _connection = ownedConnection;

    public string Description
    {
        get
        {
            try
            {
                dynamic info = _session.Info;
                return $"{info.SystemName} / {info.Client}";
            }
            catch (Exception exception) when (exception is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
            {
                return "SAP";
            }
        }
    }

    internal void Logon(SapLogon logon)
    {
        if (!Exists("wnd[0]/usr/txtRSYST-BNAME")) throw new InvalidOperationException("The connection did not show the SAP logon screen (is single sign-on on? then use sap --action:attach)");
        SetText("wnd[0]/usr/txtRSYST-MANDT", logon.Client);
        SetText("wnd[0]/usr/txtRSYST-BNAME", logon.User);
        SetText("wnd[0]/usr/pwdRSYST-BCODE", logon.Password);
        if (!string.IsNullOrWhiteSpace(logon.Language)) SetText("wnd[0]/usr/txtRSYST-LANGU", logon.Language);
        SendKey(0, "wnd[0]");

        // "User already logged on": the pop-up asks what to do with the other sessions.
        if (Exists("wnd[1]/usr/radMULTI_LOGON_OPT2"))
        {
            switch (logon.MultipleLogon)
            {
                case SapMultipleLogon.Continue:
                    Select("wnd[1]/usr/radMULTI_LOGON_OPT2");
                    break;
                case SapMultipleLogon.EndOthers:
                    Select("wnd[1]/usr/radMULTI_LOGON_OPT1");
                    break;
                default:
                    Select("wnd[1]/usr/radMULTI_LOGON_OPT3");
                    SendKey(0, "wnd[1]");
                    throw new InvalidOperationException($"{logon.User} is already signed in to this SAP system (--multiplelogon:fail)");
            }
            SendKey(0, "wnd[1]");
        }
        if (Exists("wnd[1]/usr/pwdRSYST-NCODE")) throw new InvalidOperationException($"SAP asks {logon.User} to choose a new password: sign in once by hand, then run the task again");
        var status = StatusBar();
        if (Exists("wnd[0]/usr/txtRSYST-BNAME")) throw new InvalidOperationException($"SAP did not sign {logon.User} in: {(status.Text.Length > 0 ? status.Text : "check the client, user and password")}");
    }

    public void StartTransaction(string code) => Do($"start transaction {code}", () => _session.StartTransaction(code));

    public void SetText(string id, string value) => Do(id, () => Find(id).Text = value);

    public string GetText(string id) => Do(id, () => (string)Find(id).Text);

    public void Press(string id) => Do(id, () => Find(id).Press());

    public void Select(string id) => Do(id, () => Find(id).Select());

    public void SetChecked(string id, bool value) => Do(id, () => Find(id).Selected = value);

    public void SetComboValue(string id, string value) => Do(id, () =>
    {
        dynamic combo = Find(id);
        dynamic entries = combo.Entries;
        for (var i = 0; i < (int)entries.Count; i++)
        {
            dynamic entry = entries.ElementAt(i);
            if (string.Equals((string)entry.Key, value, StringComparison.OrdinalIgnoreCase) || string.Equals((string)entry.Value, value, StringComparison.OrdinalIgnoreCase))
            {
                combo.Key = (string)entry.Key;
                return;
            }
        }
        throw new InvalidOperationException($"The dropdown {id} has no entry '{value}'");
    });

    public void SetFocus(string id) => Do(id, () => Find(id).SetFocus());

    public void DoubleClick(string id, int? row, string? column) => Do(id, () =>
    {
        dynamic component = Find(id);
        if (row is { } r && column is not null) component.DoubleClickCell(r, column);
        else if ((string)component.Type == "GuiShell") component.DoubleClickCurrentCell();
        else
        {
            component.SetFocus();
            SendKey(2, WindowOf(id));
        }
    });

    public void SelectRows(string id, IReadOnlyList<int> rows) => Do(id, () =>
    {
        dynamic component = Find(id);
        if ((string)component.Type == "GuiTableControl")
        {
            foreach (var row in rows) component.GetAbsoluteRow(row).Selected = true;
        }
        else
        {
            component.SelectedRows = string.Join(",", rows);
        }
    });

    public void SendKey(int key, string window) => Do(window, () => Find(window).SendVKey(key));

    public bool Exists(string id)
    {
        try
        {
            return _session.FindById(id, false) is not null;
        }
        catch (COMException)
        {
            return false;
        }
    }

    public string? GetProperty(string id, string property) => Do(id, () =>
    {
        object component = Find(id);
        var value = component.GetType().InvokeMember(property, BindingFlags.GetProperty, null, component, null);
        return value?.ToString();
    });

    public SapTable GetTable(string id, int maxRows) => Do(id, () =>
    {
        dynamic component = Find(id);
        return (string)component.Type == "GuiTableControl" ? ReadTableControl(component, maxRows) : ReadGrid(component, maxRows);
    });

    /// <summary>An ALV grid (GuiGridView): rows are loaded as they come into view, so the grid is scrolled through.</summary>
    private static SapTable ReadGrid(dynamic grid, int maxRows)
    {
        var columnIds = new List<string>();
        dynamic order = grid.ColumnOrder;
        for (var i = 0; i < (int)order.Count; i++) columnIds.Add((string)order.ElementAt(i));
        object gridObject = grid;
        var titles = columnIds.Select(column => Title(gridObject, column)).ToList();
        var count = Math.Min((int)grid.RowCount, maxRows);
        var visible = Math.Max(1, (int)grid.VisibleRowCount);
        var rows = new List<IReadOnlyList<string>>(count);
        for (var row = 0; row < count; row++)
        {
            if (row % visible == 0) grid.FirstVisibleRow = row;
            var cells = new List<string>(columnIds.Count);
            foreach (var column in columnIds) cells.Add((string)grid.GetCellValue(row, column));
            rows.Add(cells);
        }
        return new SapTable(titles, rows);
    }

    private static string Title(object grid, string column)
    {
        try
        {
            return (string)((dynamic)grid).GetDisplayedColumnTitle(column);
        }
        catch (COMException)
        {
            return column;
        }
    }

    /// <summary>A table control (GuiTableControl): only visible rows exist, so its scroll bar is moved page by page.</summary>
    private static SapTable ReadTableControl(dynamic table, int maxRows)
    {
        var columns = new List<string>();
        for (var i = 0; i < (int)table.Columns.Count; i++) columns.Add((string)table.Columns.ElementAt(i).Title);
        var total = Math.Min((int)table.RowCount, maxRows);
        var rows = new List<IReadOnlyList<string>>(total);
        var position = 0;
        while (rows.Count < total)
        {
            table.VerticalScrollbar.Position = position;
            var visible = (int)table.VisibleRowCount;
            for (var i = 0; i < visible && rows.Count < total; i++)
            {
                var cells = new List<string>(columns.Count);
                for (var c = 0; c < columns.Count; c++)
                {
                    try
                    {
                        cells.Add((string)table.GetCell(i, c).Text);
                    }
                    catch (COMException)
                    {
                        cells.Add(string.Empty);
                    }
                }
                rows.Add(cells);
            }
            if (visible == 0) break;
            position += visible;
        }
        return new SapTable(columns, rows);
    }

    public SapStatus StatusBar()
    {
        try
        {
            dynamic bar = _session.FindById("wnd[0]/sbar", false);
            return bar is null ? new SapStatus(string.Empty, string.Empty) : new SapStatus((string)bar.MessageType, (string)bar.Text);
        }
        catch (COMException)
        {
            return new SapStatus(string.Empty, string.Empty);
        }
    }

    public string WindowTitle(string window) => Do(window, () => (string)Find(window).Text);

    public void Close()
    {
        try
        {
            _session.SendCommand("/nex");
        }
        catch (COMException)
        {
            // Already gone.
        }
        _connection = null;
    }

    public void Dispose()
    {
        if (_connection is not null) Close();
        try
        {
            Marshal.FinalReleaseComObject(_session);
        }
        catch (ArgumentException)
        {
            // Not a COM object (tests) or already released.
        }
    }

    private dynamic Find(string id)
    {
        dynamic? component;
        try
        {
            component = _session.FindById(id, false);
        }
        catch (COMException exception)
        {
            throw new InvalidOperationException($"SAP could not look for {id}: {SapGuiScripting.Clean(exception.Message)}", exception);
        }
        return component ?? throw new InvalidOperationException($"SAP has no component {id} on the screen (wrong transaction or screen? copy the id from SAP's script recorder)");
    }

    private static string WindowOf(string id) => id.StartsWith("wnd[", StringComparison.Ordinal) && id.IndexOf(']') is var end and > 0 ? id[..(end + 1)] : "wnd[0]";

    private static T Do<T>(string what, Func<T> action)
    {
        try
        {
            return action();
        }
        catch (COMException exception)
        {
            throw new InvalidOperationException($"SAP refused {what}: {SapGuiScripting.Clean(exception.Message)}", exception);
        }
        catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException exception)
        {
            throw new InvalidOperationException($"{what} does not support this (is it the right kind of component?): {exception.Message}", exception);
        }
    }

    private static void Do(string what, Action action) => Do<object?>(what, () =>
    {
        action();
        return null;
    });
}
