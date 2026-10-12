namespace Task1.Agent.Core.Models;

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

    /// <summary>Capabilities every agent of this version has.</summary>
    public static readonly string[] Always = [VariableSyntax.Capability, FlowBlocks, ScreenConditions, ErrorHandling, WebExtract, Formulas];
}
