namespace Botream.Agent.Core.Interfaces;

/// <summary>A table read from SAP (an ALV grid or a table control): column titles and the rows' texts.</summary>
public sealed record SapTable(IReadOnlyList<string> Columns, IReadOnlyList<IReadOnlyList<string>> Rows);

/// <summary>The status bar at the bottom of the SAP window: S(uccess), W(arning), E(rror), A(bort), I(nfo) or empty.</summary>
public sealed record SapStatus(string Type, string Text);

/// <summary>A component of the SAP GUI found at a point of the screen (for capturing its id in the editor).</summary>
public sealed record SapElement(string Id, string Type, string Text);

/// <summary>Signs in to SAP and attaches to open sessions through SAP GUI Scripting (the SAP GUI for Windows must run on the agent machine with scripting allowed).</summary>
public interface ISapGui
{
    /// <summary>
    /// Opens the connection named in SAP Logon (its description, e.g. "PRD - Production"), signs in
    /// and returns the new session; SAP Logon is started when it is not running.
    /// </summary>
    Task<ISapSession> LogonAsync(SapLogon logon, TimeSpan timeout, CancellationToken cancellationToken);

    /// <summary>An open session: of the connection whose description matches (wildcards), or the first one; <paramref name="index"/> picks among its sessions.</summary>
    ISapSession Attach(string? connection, int index);

    /// <summary>The component under a screen point in an open SAP window, or null.</summary>
    SapElement? ElementAt(int x, int y);
}

/// <summary>What <c>sap --action:logon</c> needs.</summary>
public sealed record SapLogon(string Connection, string Client, string User, string Password, string? Language, SapMultipleLogon MultipleLogon);

/// <summary>What to do when SAP says the user is already signed in elsewhere.</summary>
public enum SapMultipleLogon
{
    /// <summary>Keep the other sessions and sign in as well (when the system allows it).</summary>
    Continue,

    /// <summary>End the other sessions of the user.</summary>
    EndOthers,

    /// <summary>Stop: the logon fails.</summary>
    Fail,
}

/// <summary>
/// One SAP session (a window of a connection). Components are addressed by their scripting id,
/// relative to the session (<c>wnd[0]/usr/ctxtVBAK-AUART</c>) as SAP's script recorder writes them.
/// Problems come as <see cref="InvalidOperationException"/> with a readable message.
/// </summary>
public interface ISapSession : IDisposable
{
    /// <summary>The system and client, e.g. "PRD / 100".</summary>
    string Description { get; }

    void StartTransaction(string code);

    void SetText(string id, string value);

    string GetText(string id);

    /// <summary>Presses a button (or a menu entry, or a toolbar button).</summary>
    void Press(string id);

    /// <summary>Selects a radio button, a tab or a menu entry.</summary>
    void Select(string id);

    void SetChecked(string id, bool value);

    /// <summary>Chooses the entry with this key (or, failing that, this text) in a dropdown.</summary>
    void SetComboValue(string id, string value);

    void SetFocus(string id);

    /// <summary>Double-clicks a component, or a cell of an ALV grid when <paramref name="row"/> and <paramref name="column"/> are given.</summary>
    void DoubleClick(string id, int? row, string? column);

    /// <summary>Selects rows of an ALV grid or a table control (0-based).</summary>
    void SelectRows(string id, IReadOnlyList<int> rows);

    /// <summary>A virtual key (0 Enter, 3 Back, 8 Execute, 11 Save, 12 Cancel…) in a window of the session (<c>wnd[0]</c>, <c>wnd[1]</c>…).</summary>
    void SendKey(int key, string window);

    bool Exists(string id);

    string? GetProperty(string id, string property);

    SapTable GetTable(string id, int maxRows);

    SapStatus StatusBar();

    /// <summary>The window title of the session's main window or a pop-up (<c>wnd[1]</c>).</summary>
    string WindowTitle(string window);

    /// <summary>Signs off and closes the connection.</summary>
    void Close();
}
