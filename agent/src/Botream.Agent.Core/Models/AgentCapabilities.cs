namespace Botream.Agent.Core.Models;

/// <summary>
/// What this agent announces in its connection handshake, so the server only sends it tasks it
/// can run (and converts or refuses the rest for older agents).
/// </summary>
public static class AgentCapabilities
{
    /// <summary>
    /// The flow features the engine runs itself: the <c>retry</c> block and <c>loop --index</c> /
    /// <c>loop --type:condition --check:after</c>. The server refuses tasks with them for agents
    /// that do not announce it.
    /// </summary>
    public const string FlowBlocks = "flow-blocks";

    /// <summary>
    /// The screen conditions of <c>if</c>/<c>elseif</c>: <c>elementexists</c>, <c>desktopelementexists</c>,
    /// <c>imageexists</c> and their "not" forms. For agents without it the server rewrites them into
    /// a wait and <c>if --type:boolean</c>.
    /// </summary>
    public const string ScreenConditions = "screen-conditions";

    /// <summary>
    /// Task-level error handling: the task error handler (<c>onerror … endonerror</c>) and the
    /// per-command <c>--onerror:continue</c> / <c>--errorto</c>. The server refuses tasks with them
    /// for agents that do not announce it.
    /// </summary>
    public const string ErrorHandling = "error-handling";

    /// <summary>
    /// <c>capture --action:extract</c> (the Extract data wizard: repeating items into a datatable,
    /// page after page) and the wizard's live preview (<c>capture:web:preview</c>). The server
    /// refuses tasks with it for agents that do not announce it.
    /// </summary>
    public const string WebExtract = "web-extract";

    /// <summary>
    /// Formulas in values (<c>--value:=$price$ * 1.2</c>): the agent calculates the params the server
    /// lists in <see cref="CommandNode.Formulas"/>. The server refuses tasks with formulas for agents
    /// that do not announce it.
    /// </summary>
    public const string Formulas = "formulas";

    /// <summary>
    /// Data table operations: <c>join</c> (with <c>--with</c>), <c>distinct</c>, <c>groupby</c>,
    /// <c>lookup</c>, <c>aggregate</c> and <c>addcolumn --value</c>. The server refuses tasks with them
    /// for agents that do not announce it.
    /// </summary>
    public const string TableOperations = "table-operations";

    /// <summary>
    /// Microsoft Excel through COM: <c>excel --action:open --engine:excel</c> and the actions only it
    /// has (<c>runmacro</c>, <c>refreshall</c>, <c>exportpdf</c>, <c>autofit</c>). The server refuses
    /// tasks with them for agents that do not announce it.
    /// </summary>
    public const string ExcelApp = "excel-app";

    /// <summary>
    /// The UI technology of desktop elements: <c>--technology:auto|uia3|uia2</c> on commands that
    /// locate one, and <c>technology</c> in the desktop capture request and result.
    /// </summary>
    public const string DesktopTechnology = "desktop-technology";

    /// <summary>
    /// <c>technology: auto</c> in the web capture request (<c>capture:web:start</c>): besides the
    /// page picker, a click on the browser's own UI (native dialogs, address bar, bubbles) is
    /// captured with UI Automation and answered as <c>desktopElement</c> in <c>capture:web:result</c>.
    /// </summary>
    public const string WebTechnology = "web-technology";

    /// <summary>
    /// The <c>document</c> command (OCR of scanned documents and document understanding) and
    /// <c>:table(...)</c> fields of <c>ai --action:extract</c>. The server refuses tasks with them for
    /// agents that do not announce it.
    /// </summary>
    public const string Documents = "documents";

    /// <summary>
    /// <c>mail</c> (and <c>loop --type:mail</c>) signing in with a typed-in <c>--username</c> and
    /// <c>--password</c> instead of a vault credential. The server refuses tasks with them for agents
    /// that do not announce it.
    /// </summary>
    public const string MailLogin = "mail-login";

    /// <summary><c>mail --action:send</c> without <c>--smtp</c> goes out with the server's mail settings (<c>mail:send</c>).</summary>
    public const string ServerMail = "server-mail";

    /// <summary><c>file --action:tobase64|frombase64</c>.</summary>
    public const string FileBase64 = "file-base64";

    /// <summary>
    /// The agent keeps the secret the server issues (<c>agent:secret</c>) and sends it back as
    /// <c>agentSecret</c> on every connection.
    /// </summary>
    public const string AgentSecret = "agent-secret";

    /// <summary>Capabilities every agent of this version has.</summary>
    public static readonly string[] Always = [VariableSyntax.Capability, FlowBlocks, ScreenConditions, ErrorHandling, WebExtract, Formulas, TableOperations, ExcelApp, DesktopTechnology, WebTechnology, Documents, MailLogin, ServerMail, FileBase64, AgentSecret];
}
