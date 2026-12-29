using System.Text.RegularExpressions;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;
using Botream.Agent.Execution.Vision;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>image --action:find|exists|click|doubleclick|rightclick|hover|waitvanish</c>: finds a picture
/// (marked in the editor, or a file) on the screen or in a window, for screens whose elements cannot
/// be captured (Citrix, remote desktops, canvas apps). Positions are counted from the window's
/// top-left corner (or the screen's), as for <c>ocr</c> and <c>mouse</c>.
/// </summary>
public sealed partial class ImageExecutor(IDesktopAutomationFactory factory) : ICommandExecutor
{
    private static readonly TimeSpan Pause = TimeSpan.FromMilliseconds(300);

    public string CommandType => "image";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        if (action is not ("find" or "exists" or "click" or "doubleclick" or "rightclick" or "hover" or "waitvanish"))
        {
            throw new DslRuntimeException($"Unknown image action '{command.Param("action")}'. Use find, exists, click, doubleclick, rightclick, hover or waitvanish");
        }
        var needle = Needle(command, context);
        var window = command.Param("window") is null ? null : DesktopParams.Window(command, context);
        var similarity = (double)command.Number(context, "similarity", 90);
        if (similarity is < 50 or > 100) throw new DslRuntimeException("--similarity is a percentage from 50 to 100");
        var timeout = DesktopParams.Timeout(command, context, action == "exists" ? 0 : 10);
        var desktop = DesktopParams.Session(context, factory);

        if (action == "waitvanish")
        {
            var until = DateTime.UtcNow + timeout;
            while (await LookAsync(desktop, window, needle, similarity / 100, cancellationToken) is not null)
            {
                if (DateTime.UtcNow >= until) throw new DslRuntimeException($"The picture is still on the screen after {timeout.TotalSeconds:0.#} s");
                await Task.Delay(Pause, cancellationToken);
            }
            return;
        }

        var match = await WaitForAsync(desktop, window, needle, similarity / 100, timeout, cancellationToken);
        switch (action)
        {
            case "find":
                if (match is null) context.Log(ExecutionLogLevel.Info, "The picture was not found on the screen");
                Web.SetOutput(command, context, Record(match), required: true);
                return;
            case "exists":
                Web.SetOutput(command, context, match is not null, required: true);
                return;
        }

        if (match is null) throw new DslRuntimeException($"The picture was not found on the screen within {timeout.TotalSeconds:0.#} s (similarity {similarity:0}% or more)");
        var x = match.CenterX + (int)command.Number(context, "offsetx", 0);
        var y = match.CenterY + (int)command.Number(context, "offsety", 0);
        var mouse = action switch
        {
            "doubleclick" => MouseAction.DoubleClick,
            "rightclick" => MouseAction.RightClick,
            "hover" => MouseAction.Move,
            _ => MouseAction.Click,
        };
        context.Log(ExecutionLogLevel.Debug, $"Picture found at {match.X},{match.Y} ({match.Score * 100:0.#}% similar)");
        await desktop.MouseAsync(window, new MouseRequest(mouse, x, y), TimeSpan.FromSeconds(5), cancellationToken);
    }

    /// <summary><c>--similarity</c> (percent, default 90) as the lowest match score, 0.5 to 1.</summary>
    internal static double MinScore(CommandNode command, TaskExecutionContext context)
    {
        var similarity = (double)command.Number(context, "similarity", 90);
        return similarity is < 50 or > 100 ? throw new DslRuntimeException("--similarity is a percentage from 50 to 100") : similarity / 100;
    }

    /// <summary>Looks until the picture appears or the time is up; null when it did not.</summary>
    private static async Task<ImageMatch?> WaitForAsync(IDesktopAutomation desktop, WindowQuery? window, GrayImage needle, double minScore, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var until = DateTime.UtcNow + timeout;
        while (true)
        {
            var match = await LookAsync(desktop, window, needle, minScore, cancellationToken);
            if (match is not null || DateTime.UtcNow >= until) return match;
            await Task.Delay(Pause, cancellationToken);
        }
    }

    /// <summary>The best spot that looks like the picture on the screen (or in the window) now; null when there is none.</summary>
    internal static async Task<ImageMatch?> LookAsync(IDesktopAutomation desktop, WindowQuery? window, GrayImage needle, double minScore, CancellationToken cancellationToken)
    {
        ScreenSnapshot screen;
        try
        {
            screen = await desktop.CaptureScreenAsync(window, null, TimeSpan.FromSeconds(10), cancellationToken);
        }
        catch (TimeoutException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
        return ImageMatcher.FindBest(GrayImage.FromBgra(screen.Width, screen.Height, screen.Pixels), needle, minScore);
    }

    /// <summary>
    /// The picture of <c>--image</c>: one marked in the editor (sent with the run by its id), or a
    /// picture file on the agent machine. Read once per run.
    /// </summary>
    internal static GrayImage Needle(CommandNode command, TaskExecutionContext context)
    {
        var reference = command.Text(context, "image").Trim();
        if (reference.Length == 0) throw new DslRuntimeException("--image is empty: mark the picture on the screen or give a picture file");
        var cache = context.GetOrAddResource(() => new NeedleCache());
        lock (cache)
        {
            if (cache.TryGetValue(reference, out var cached)) return cached;
            ScreenSnapshot picture;
            try
            {
                picture = context.Pictures.TryGetValue(reference, out var data)
                    ? PictureFile.Decode(data)
                    : ImageId().IsMatch(reference)
                        ? throw new DslRuntimeException("The marked picture was not sent with the run (an older server?); mark it again or use a picture file")
                        : PictureFile.Load(Path.GetFullPath(reference));
            }
            catch (Exception exception) when (exception is FileNotFoundException or InvalidOperationException)
            {
                throw new DslRuntimeException(exception.Message);
            }
            var needle = GrayImage.FromBgra(picture.Width, picture.Height, picture.Pixels);
            cache[reference] = needle;
            return needle;
        }
    }

    private static Dictionary<string, object?> Record(ImageMatch? match)
    {
        var record = ValueConverter.NewRecord();
        record["Found"] = match is not null;
        record["X"] = match is null ? null : (decimal)match.X;
        record["Y"] = match is null ? null : (decimal)match.Y;
        record["Width"] = match is null ? null : (decimal)match.Width;
        record["Height"] = match is null ? null : (decimal)match.Height;
        record["CenterX"] = match is null ? null : (decimal)match.CenterX;
        record["CenterY"] = match is null ? null : (decimal)match.CenterY;
        record["Similarity"] = match is null ? null : Math.Round((decimal)match.Score * 100, 1);
        return record;
    }

    /// <summary>A capture image id (a GUID).</summary>
    [GeneratedRegex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOptions.IgnoreCase)]
    private static partial Regex ImageId();

    private sealed class NeedleCache : Dictionary<string, GrayImage>
    {
        public NeedleCache()
            : base(StringComparer.OrdinalIgnoreCase)
        {
        }
    }
}
