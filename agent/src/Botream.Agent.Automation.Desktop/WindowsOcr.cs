using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Desktop;

/// <summary>
/// Windows' built-in OCR (<c>Windows.Media.Ocr</c>): no extra component to install, the languages
/// are the ones added in Windows settings. Pictures wider or taller than the engine allows are
/// scaled down first; positions are given in the original picture's pixels.
/// </summary>
public sealed class WindowsOcr : IOcrEngine
{
    public IReadOnlyList<string> Languages => OcrEngine.AvailableRecognizerLanguages.Select(language => language.LanguageTag).ToList();

    public async Task<OcrReading> ReadAsync(ScreenSnapshot picture, string? language, CancellationToken cancellationToken)
    {
        if (picture.Width <= 0 || picture.Height <= 0) return new OcrReading(string.Empty, []);
        using var bitmap = new Bitmap(picture.Width, picture.Height, PixelFormat.Format32bppArgb);
        var data = bitmap.LockBits(new Rectangle(0, 0, picture.Width, picture.Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            for (var row = 0; row < picture.Height; row++)
            {
                Marshal.Copy(picture.Pixels, row * picture.Width, data.Scan0 + row * data.Stride, picture.Width);
            }
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
        return await RecognizeAsync(bitmap, language, cancellationToken);
    }

    public async Task<OcrReading> ReadFileAsync(string path, string? language, CancellationToken cancellationToken)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"Picture not found: {path}", path);
        using var image = Image.FromFile(path);
        using var bitmap = new Bitmap(image);
        return await RecognizeAsync(bitmap, language, cancellationToken);
    }

    /// <summary>The text of a picture given as bytes (PNG, JPEG, BMP, TIFF, GIF).</summary>
    public async Task<OcrReading> ReadPictureAsync(byte[] picture, string? language, CancellationToken cancellationToken)
    {
        using var stream = new MemoryStream(picture);
        using var image = Image.FromStream(stream);
        using var bitmap = new Bitmap(image);
        return await RecognizeAsync(bitmap, language, cancellationToken);
    }

    private static OcrEngine CreateEngine(string? language)
    {
        if (string.IsNullOrWhiteSpace(language))
        {
            return OcrEngine.TryCreateFromUserProfileLanguages()
                ?? OcrEngine.AvailableRecognizerLanguages.Select(OcrEngine.TryCreateFromLanguage).FirstOrDefault(engine => engine is not null)
                ?? throw new InvalidOperationException("No OCR language is installed on this machine. Add one under Settings â†’ Time & language â†’ Language (with the 'Optical character recognition' feature)");
        }
        if (!Language.IsWellFormed(language)) throw new ArgumentException($"'{language}' is not a language tag (use e.g. en, en-US, tr, de)");
        // "tr" matches "tr-TR" and the like.
        var match = OcrEngine.AvailableRecognizerLanguages.FirstOrDefault(candidate =>
            candidate.LanguageTag.Equals(language, StringComparison.OrdinalIgnoreCase)
            || candidate.LanguageTag.StartsWith(language + "-", StringComparison.OrdinalIgnoreCase));
        return (match is null ? null : OcrEngine.TryCreateFromLanguage(match))
            ?? throw new InvalidOperationException($"OCR language '{language}' is not installed on this machine. Installed: {string.Join(", ", OcrEngine.AvailableRecognizerLanguages.Select(candidate => candidate.LanguageTag))}");
    }

    private static async Task<OcrReading> RecognizeAsync(Bitmap original, string? language, CancellationToken cancellationToken)
    {
        var engine = CreateEngine(language);
        // The engine refuses very large pictures; scale down and map the positions back.
        var limit = (int)OcrEngine.MaxImageDimension;
        var scale = Math.Min(1d, (double)limit / Math.Max(original.Width, original.Height));
        using var scaled = scale < 1 ? Resize(original, (int)(original.Width * scale), (int)(original.Height * scale)) : null;
        var source = scaled ?? original;

        using var softwareBitmap = ToSoftwareBitmap(source);
        cancellationToken.ThrowIfCancellationRequested();
        var result = await engine.RecognizeAsync(softwareBitmap).AsTask(cancellationToken);
        var lines = result.Lines.Select(line =>
        {
            var words = line.Words.ToList();
            var left = words.Min(word => word.BoundingRect.X);
            var top = words.Min(word => word.BoundingRect.Y);
            var right = words.Max(word => word.BoundingRect.X + word.BoundingRect.Width);
            var bottom = words.Max(word => word.BoundingRect.Y + word.BoundingRect.Height);
            return new Botream.Agent.Core.Interfaces.OcrLine(line.Text, (int)Math.Round(left / scale), (int)Math.Round(top / scale), (int)Math.Round((right - left) / scale), (int)Math.Round((bottom - top) / scale));
        }).ToList();
        return new OcrReading(string.Join(Environment.NewLine, lines.Select(line => line.Text)), lines);
    }

    private static SoftwareBitmap ToSoftwareBitmap(Bitmap bitmap)
    {
        var rect = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
        var data = bitmap.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            var bytes = new byte[data.Stride * bitmap.Height];
            Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
            // Format32bppArgb is BGRA in memory; rows are padded to the stride, which the engine accepts as-is when it equals width * 4.
            if (data.Stride != bitmap.Width * 4)
            {
                var packed = new byte[bitmap.Width * 4 * bitmap.Height];
                for (var row = 0; row < bitmap.Height; row++) System.Buffer.BlockCopy(bytes, row * data.Stride, packed, row * bitmap.Width * 4, bitmap.Width * 4);
                bytes = packed;
            }
            return SoftwareBitmap.CreateCopyFromBuffer(bytes.AsBuffer(), BitmapPixelFormat.Bgra8, bitmap.Width, bitmap.Height, BitmapAlphaMode.Ignore);
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }

    private static Bitmap Resize(Bitmap source, int width, int height)
    {
        var result = new Bitmap(Math.Max(1, width), Math.Max(1, height), PixelFormat.Format32bppArgb);
        using var graphics = Graphics.FromImage(result);
        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
        graphics.DrawImage(source, 0, 0, result.Width, result.Height);
        return result;
    }
}
