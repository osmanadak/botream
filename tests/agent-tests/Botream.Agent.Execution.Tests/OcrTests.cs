using System.Drawing;
using System.Drawing.Imaging;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public sealed class OcrTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-ocr-").FullName;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private sealed class FakeOcr : IOcrEngine
    {
        public List<string?> Languages { get; } = ["en-US", "tr-TR"];

        IReadOnlyList<string> IOcrEngine.Languages => Languages.OfType<string>().ToList();

        public (string? Path, string? Language, int Width) Last { get; private set; }

        private static OcrReading Reading() => new(
            "Invoice total" + Environment.NewLine + "Toplam: 1.250,00",
            [new OcrLine("Invoice total", 10, 5, 120, 18), new OcrLine("Toplam: 1.250,00", 10, 40, 160, 20)]);

        public Task<OcrReading> ReadAsync(ScreenSnapshot picture, string? language, CancellationToken cancellationToken)
        {
            Last = (null, language, picture.Width);
            return Task.FromResult(Reading());
        }

        public Task<OcrReading> ReadFileAsync(string path, string? language, CancellationToken cancellationToken)
        {
            Last = (path, language, 0);
            return Task.FromResult(Reading());
        }
    }

    [Fact]
    public async Task Reads_finds_and_positions_text_relative_to_the_area()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(new ScreenSnapshot(300, 100, new int[300 * 100]));
        var ocr = new FakeOcr();
        var engine = CreateEngine(new OcrExecutor(desktop, ocr));
        var (result, context, log) = await RunAsync(
        [
            Cmd("ocr", P("action", "read"), P("window", "Invoices*"), P("x", "100"), P("y", "200"), P("width", "300"), P("height", "100"), P("language", "tr"), P("output", "text")),
            Cmd("ocr", P("action", "readlines"), P("output", "lines")),
            Cmd("ocr", P("action", "find"), P("text", "toplam"), P("x", "100"), P("y", "200"), P("width", "300"), P("height", "100"), P("output", "pos")),
            Cmd("ocr", P("action", "find"), P("text", "nowhere"), P("x", "100"), P("y", "200"), P("width", "300"), P("height", "100"), P("output", "missing")),
            Cmd("ocr", P("action", "read"), P("file", Path.Combine(_folder, "scan.png")), P("output", "fromFile")),
            Cmd("ocr", P("action", "languages"), P("output", "languages")),
        ], engine: engine);

        Assert.True(result.Error is null, string.Join("\n", log.Messages()));
        Assert.StartsWith("Invoice total", (string)context.GetVariable("text")!);
        Assert.Equal(new ScreenArea(100, 200, 300, 100), desktop.LastArea);
        Assert.Equal(2, ((List<object?>)context.GetVariable("lines")!).Count);
        var pos = (Dictionary<string, object?>)context.GetVariable("pos")!;
        Assert.Equal(true, pos["Found"]);
        Assert.Equal("Toplam: 1.250,00", pos["Text"]);
        Assert.Equal(110m, pos["X"]); // area origin + line position
        Assert.Equal(240m, pos["Y"]);
        Assert.Equal(190m, pos["CenterX"]);
        var missing = (Dictionary<string, object?>)context.GetVariable("missing")!;
        Assert.Equal(false, missing["Found"]);
        Assert.Null(missing["X"]);
        Assert.Equal(Path.Combine(_folder, "scan.png"), ocr.Last.Path);
        Assert.Equal(["en-US", "tr-TR"], ((List<object?>)context.GetVariable("languages")!).Cast<string>());

        var (unsupported, _, _) = await RunAsync([Cmd("ocr", P("action", "read"), P("output", "t"))], engine: CreateEngine(new OcrExecutor(desktop, null)));
        Assert.Contains("OCR is not available", unsupported.Error!.Message);
    }

    /// <summary>Windows' own OCR on a rendered picture (needs an OCR language installed, as every Windows 10/11 has for its display language).</summary>
    [Fact]
    public async Task Windows_ocr_reads_rendered_text()
    {
        var ocr = new WindowsOcr();
        if (ocr.Languages.Count == 0) return; // no language pack: nothing to test against
        var file = Path.Combine(_folder, "text.png");
        using (var bitmap = new Bitmap(600, 160))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var font = new Font("Arial", 28, FontStyle.Bold))
        {
            graphics.Clear(Color.White);
            graphics.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
            graphics.DrawString("Invoice 2026", font, Brushes.Black, 20, 20);
            graphics.DrawString("Total 1250", font, Brushes.Black, 20, 90);
            bitmap.Save(file, ImageFormat.Png);
        }

        var reading = await ocr.ReadFileAsync(file, null, CancellationToken.None);
        Assert.Contains("Invoice", reading.Text);
        Assert.Contains("1250", reading.Text.Replace(" ", string.Empty));
        var total = reading.Lines.First(line => line.Text.Contains("Total", StringComparison.OrdinalIgnoreCase));
        Assert.InRange(total.Y, 70, 130);
        Assert.InRange(total.X, 0, 60);

        // The same picture as a screen snapshot (BGRA pixels).
        using var again = new Bitmap(file);
        var pixels = new int[again.Width * again.Height];
        var data = again.LockBits(new Rectangle(0, 0, again.Width, again.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            for (var row = 0; row < again.Height; row++) System.Runtime.InteropServices.Marshal.Copy(data.Scan0 + row * data.Stride, pixels, row * again.Width, again.Width);
        }
        finally
        {
            again.UnlockBits(data);
        }
        var fromScreen = await ocr.ReadAsync(new ScreenSnapshot(again.Width, again.Height, pixels), ocr.Languages[0], CancellationToken.None);
        Assert.Contains("Invoice", fromScreen.Text);

        await Assert.ThrowsAsync<InvalidOperationException>(() => ocr.ReadFileAsync(file, "xx-ZZ", CancellationToken.None));
    }
}
