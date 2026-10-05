namespace Task1.Agent.Core.Interfaces;

/**
 * Exchanged as JSON (the server's AI exploration defines the shapes, see ai-explore-schemas.ts in
 * @task1/shared), so the host only passes them through.
 */

/// <summary>
/// A browser the AI task generator drives: it reads the page (a snapshot of its interactive
/// elements, numbered) and performs actions on numbered elements, returning each as a recorded
/// step with the element captured as the recorder captures it.
/// </summary>
public interface IWebExplorer : IAsyncDisposable
{
    /// <summary>Opens a visible browser at the address; returns <c>{ step, snapshot }</c> as JSON.</summary>
    Task<string> StartAsync(string url, CancellationToken cancellationToken);

    /// <summary>
    /// Performs an action (<c>{ type, element?, text?, option?, keys?, url?, amount?, perform? }</c>);
    /// with <c>perform: false</c> it is only recorded. Returns <c>{ step?, error?, snapshot }</c> as JSON.
    /// </summary>
    Task<string> ActAsync(string actionJson, CancellationToken cancellationToken);
}

public interface IWebExplorerFactory
{
    IWebExplorer Create();
}
