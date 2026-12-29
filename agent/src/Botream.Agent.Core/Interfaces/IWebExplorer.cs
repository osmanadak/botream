namespace Botream.Agent.Core.Interfaces;

/**
 * Exchanged as JSON (the server's AI exploration defines the shapes, see ai-explore-schemas.ts in
 * @botream/shared), so the host only passes them through.
 */

/// <summary>
/// A browser the AI task generator drives: it reads the page (a snapshot of its interactive
/// elements, numbered, in the page and its frames) and performs actions on numbered elements,
/// returning each as a recorded step with the element captured as the recorder captures it.
/// </summary>
public interface IWebExplorer : IAsyncDisposable
{
    /// <summary>
    /// Opens a visible browser at the address; returns <c>{ step, snapshot, screenshot? }</c> as JSON.
    /// With <paramref name="screenshot"/>, a JPEG of the window with the element numbers drawn on it comes too.
    /// </summary>
    Task<string> StartAsync(string url, bool screenshot, CancellationToken cancellationToken);

    /// <summary>
    /// Performs an action (<c>{ type, element?, text?, option?, keys?, url?, amount?, perform?, screenshot? }</c>);
    /// with <c>perform: false</c> it is only recorded. Returns <c>{ step?, error?, snapshot, screenshot? }</c> as JSON.
    /// </summary>
    Task<string> ActAsync(string actionJson, CancellationToken cancellationToken);
}

public interface IWebExplorerFactory
{
    IWebExplorer Create();
}
