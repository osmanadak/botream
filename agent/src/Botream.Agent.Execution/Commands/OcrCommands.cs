using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>ocr --action:read|readlines|find|languages</c>: text on the screen (a window, or an area of
/// it or of the screen) or in a picture file, read with Windows' OCR. Positions are counted the
/// way <c>--x/--y</c> are: from the window's top-left corner, or the screen's, so a found word can
/// be clicked with <c>mouse --x:$pos.CenterX$ --y:$pos.CenterY$</c>.
/// </summary>
public sealed class OcrExecutor(IDesktopAutomationFactory factory, IOcrEngine? ocr) : ICommandExecutor
{
    public string CommandType => "ocr";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var engine = ocr ?? throw new CommandNotSupportedException("OCR is not available on this agent");
        var action = command.Required("action").ToLowerInvariant();
        if (action == "languages")
        {
            Web.SetOutput(command, context, engine.Languages.Select(language => (object?)language).ToList(), required: true);
            return;
        }

        var language = command.Param("language") is null ? null : command.Text(context, "language").Trim();
        var (result, origin) = await ReadAsync(command, context, engine, string.IsNullOrEmpty(language) ? null : language, cancellationToken);
        switch (action)
        {
            case "read":
                Web.SetOutput(command, context, result.Text, required: true);
                break;
            case "readlines":
                Web.SetOutput(command, context, result.Lines.Select(line => (object?)LineRecord(line, origin)).ToList(), required: true);
                break;
            case "find":
            {
                var wanted = command.Text(context, "text").Trim();
                if (wanted.Length == 0) throw new DslRuntimeException("--text is empty: nothing to look for");
                var match = result.Lines.FirstOrDefault(line => line.Text.Contains(wanted, StringComparison.OrdinalIgnoreCase));
                var record = match is null ? LineRecord(null, origin) : LineRecord(match, origin);
                record["Found"] = match is not null;
                if (match is null) context.Log(ExecutionLogLevel.Info, $"'{wanted}' was not found among {result.Lines.Count} lines of text");
                Web.SetOutput(command, context, record, required: true);
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown ocr action '{command.Param("action")}'");
        }
    }

    /// <summary>The text of <c>--file</c>, or of the window/screen area; with where the area starts.</summary>
    private async Task<(OcrReading Result, (int X, int Y) Origin)> ReadAsync(CommandNode command, TaskExecutionContext context, IOcrEngine engine, string? language, CancellationToken cancellationToken)
    {
        try
        {
            if (command.Param("file") is not null)
            {
                return (await engine.ReadFileAsync(FileSystem.FullPath(command, context, "file"), language, cancellationToken), (0, 0));
            }
            var window = command.Param("window") is null ? null : DesktopParams.Window(command, context);
            var area = DesktopParams.Area(command, context);
            var picture = await DesktopParams.Session(context, factory).CaptureScreenAsync(window, area, DesktopParams.Timeout(command, context, 10), cancellationToken);
            return (await engine.ReadAsync(picture, language, cancellationToken), (area?.X ?? 0, area?.Y ?? 0));
        }
        catch (Exception exception) when (exception is InvalidOperationException or ArgumentException or FileNotFoundException)
        {
            throw new DslRuntimeException(exception.Message);
        }
    }

    private static Dictionary<string, object?> LineRecord(OcrLine? line, (int X, int Y) origin)
    {
        var record = ValueConverter.NewRecord();
        record["Text"] = line?.Text;
        record["X"] = line is null ? null : (decimal)(origin.X + line.X);
        record["Y"] = line is null ? null : (decimal)(origin.Y + line.Y);
        record["Width"] = line is null ? null : (decimal)line.Width;
        record["Height"] = line is null ? null : (decimal)line.Height;
        record["CenterX"] = line is null ? null : (decimal)(origin.X + line.X + line.Width / 2);
        record["CenterY"] = line is null ? null : (decimal)(origin.Y + line.Y + line.Height / 2);
        return record;
    }
}
