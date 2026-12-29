using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;

namespace Botream.Agent.Execution.Expressions;

/// <summary>What a screen condition looks for.</summary>
public enum ScreenTarget
{
    /// <summary>A web element: <c>--dompath</c> (with <c>--frame</c>, <c>--browser</c> and <c>--fallback</c>), shown on the page.</summary>
    WebElement,

    /// <summary>A desktop element: <c>--window --by --target</c> (with <c>--fallback</c>).</summary>
    DesktopElement,

    /// <summary>A picture on the screen or in <c>--window</c>: <c>--image</c> with <c>--similarity</c>.</summary>
    Image,
}

/// <summary>
/// Answers the screen conditions of <c>if</c>/<c>elseif</c> (<c>elementexists</c>,
/// <c>desktopelementexists</c>, <c>imageexists</c> and their "not" forms); implemented by the wait
/// command, which waits for the same states.
/// </summary>
public interface IScreenStateProbe
{
    /// <summary>
    /// Waits up to <paramref name="timeout"/> until the target is there (<paramref name="shouldExist"/>)
    /// or gone; true when that happened in time. A zero timeout checks once. A missing element,
    /// window or picture is an answer (false for "there"), never an error.
    /// </summary>
    /// <param name="target">What to look for.</param>
    /// <param name="shouldExist">True to wait until it is there, false until it is gone.</param>
    /// <param name="command">The params that locate the target (the condition's or the wait's).</param>
    /// <param name="context">The run.</param>
    /// <param name="timeout">How long to wait at most.</param>
    /// <param name="cancellationToken">Stops the wait.</param>
    Task<bool> WaitForStateAsync(ScreenTarget target, bool shouldExist, CommandNode command, TaskExecutionContext context, TimeSpan timeout, CancellationToken cancellationToken);
}
