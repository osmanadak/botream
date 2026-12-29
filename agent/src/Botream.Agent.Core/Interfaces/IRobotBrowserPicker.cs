using System.Text.Json;

namespace Botream.Agent.Core.Interfaces;

/// <summary>The outcome of a pick in a browser the agent opened: "captured" with the element, or "cancelled".</summary>
public sealed record RobotPick(string Status, JsonElement? Element, string? Message);

/// <summary>How a robot browser pick started.</summary>
/// <param name="Armed">The picker shows in at least one page.</param>
/// <param name="FocusedTitle">Title of the page brought to the front, or null when none was.</param>
public sealed record RobotPickStart(bool Armed, string? FocusedTitle)
{
    public static readonly RobotPickStart None = new(false, null);
}

/// <summary>
/// Web capture in the Chrome/Edge windows tasks opened (<c>browser --action:open</c>). They run
/// with a fresh profile that has no Botream extension, so the agent shows the element picker in
/// them itself, over the DevTools protocol.
/// </summary>
public interface IRobotBrowserPicker
{
    /// <summary>True when a browser opened by a task is still running.</summary>
    bool HasOpenBrowsers { get; }

    /// <summary>
    /// Shows the picker in every page of those browsers; <paramref name="onPicked"/> is called once
    /// with the first pick or cancel. With <paramref name="focus"/> the page at <paramref name="url"/>
    /// (same address, else same site) is brought to the front; without a match only when
    /// <paramref name="focusAny"/>, then the newest page.
    /// </summary>
    Task<RobotPickStart> StartAsync(string? url, bool focus, bool focusAny, Action<RobotPick> onPicked, CancellationToken cancellationToken);

    /// <summary>Removes the picker from all pages and lets go of the browsers (they stay open).</summary>
    Task StopAsync();

    /// <summary>
    /// The Extract data wizard's preview in those browsers: reads the items matching
    /// <paramref name="itemSelector"/> (count and the first <paramref name="maxRows"/> rows) in the
    /// page at <paramref name="url"/> (same address, else same site; the newest page when
    /// <paramref name="url"/> is null). Null when no such page is open.
    /// </summary>
    Task<WebExtractPreviewResult?> PreviewExtractAsync(string? url, string itemSelector, IReadOnlyList<WebExtractColumn> columns, int maxRows, CancellationToken cancellationToken) =>
        Task.FromResult<WebExtractPreviewResult?>(null);
}

/// <summary>What a preview of the Extract data wizard found: the number of items, the first rows, and the page.</summary>
public sealed record WebExtractPreviewResult(int Count, IReadOnlyList<IReadOnlyList<string>> Rows, string Url, string Title);
