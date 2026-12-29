using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// Finding an element again when the page or window changed: <c>--fallback</c> lists other
/// locators to try when the first finds nothing (the server adds the ones derived from the
/// properties table), <c>--anchor</c> names a nearby element that does not change, so that among
/// several matches the one closest to it (in <c>--anchorposition</c>) is used.
/// </summary>
internal static class ElementLocating
{
    /// <summary>Separates the alternatives in a <c>--fallback</c> value.</summary>
    public const string FallbackSeparator = "||";

    public static IReadOnlyList<string> Fallbacks(CommandNode command, TaskExecutionContext context) =>
        command.Param("fallback") is null
            ? []
            : command.Text(context, "fallback").Split(FallbackSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    public static AnchorPosition Position(CommandNode command, TaskExecutionContext context)
    {
        var name = command.Param("anchorposition") is null ? "near" : command.Text(context, "anchorposition").Trim();
        return Enum.TryParse<AnchorPosition>(name, ignoreCase: true, out var position)
            ? position
            : throw new DslRuntimeException($"Unknown --anchorposition '{name}'. Use near, right, left, below or above");
    }

    /// <summary>
    /// Runs the action with the first locator; when that element cannot be found, with the first
    /// fallback that exists (logged as a warning, so the task gets re-captured), and when none
    /// exists, with the element <paramref name="heal"/> finds (self-healing). An action that fails
    /// although the element exists is not retried: the problem is not the locator. <paramref name="check"/>
    /// receives how the element was found (selector health).
    /// </summary>
    public static async Task WithFallbackAsync<TLocator>(
        TLocator primary,
        IReadOnlyList<TLocator> fallbacks,
        Func<TLocator, Task> action,
        Func<TLocator, Task<bool>> exists,
        Func<TLocator, string> describe,
        TaskExecutionContext context,
        Func<Task<ElementHealing.Outcome<TLocator>>>? heal = null,
        ElementCheck? check = null)
        where TLocator : class
    {
        try
        {
            await action(primary);
            check?.Report(ElementOutcome.Found);
        }
        catch (Exception exception) when (exception is not OperationCanceledException && (fallbacks.Count > 0 || heal is not null || check is not null))
        {
            if (await Quietly(exists, primary))
            {
                // Found, but the action failed: the locator is fine.
                check?.Report(ElementOutcome.Found);
                throw;
            }
            var alternative = await FirstExistingAsync(fallbacks, exists);
            if (alternative is not null)
            {
                context.Log(ExecutionLogLevel.Warning, $"Not found: {describe(primary)}. Using the fallback {describe(alternative)} instead; re-capture the element so the task stays reliable ({Brief(exception.Message)})");
                await action(alternative);
                check?.Report(ElementOutcome.Fallback);
                return;
            }
            if (heal is null)
            {
                check?.Report(ElementOutcome.Failed);
                throw;
            }
            var outcome = await heal();
            if (outcome.Locator is { } healed)
            {
                await action(healed);
                check?.Report(ElementOutcome.Healed, outcome.Score);
                return;
            }
            check?.Report(ElementOutcome.Failed, outcome.Score);
            // The step fails as before, now saying how close the best match came.
            throw new DslRuntimeException($"{Brief(exception.Message)}. {outcome.Problem}");
        }
    }

    /// <summary>The first fallback that exists right now, or null.</summary>
    public static async Task<TLocator?> FirstExistingAsync<TLocator>(IReadOnlyList<TLocator> fallbacks, Func<TLocator, Task<bool>> exists)
        where TLocator : class
    {
        foreach (var candidate in fallbacks)
        {
            if (await Quietly(exists, candidate)) return candidate;
        }
        return null;
    }

    /// <summary>An existence check must never turn a clear "not found" into a selector syntax error.</summary>
    private static async Task<bool> Quietly<TLocator>(Func<TLocator, Task<bool>> exists, TLocator locator)
    {
        try
        {
            return await exists(locator);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            return false;
        }
    }

    private static string Brief(string message)
    {
        var line = message.Split('\n')[0].Trim();
        return line.Length > 160 ? line[..160] + "…" : line;
    }
}
