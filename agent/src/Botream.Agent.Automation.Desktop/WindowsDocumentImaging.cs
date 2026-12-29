using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using Windows.Data.Pdf;
using Windows.Storage.Streams;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Desktop;

/// <summary>
/// Document pictures with what Windows has built in: PDF pages are rendered with
/// <c>Windows.Data.Pdf</c> (no PDF program needed), read with Windows' OCR (<see cref="WindowsOcr"/>)
/// and made into JPEGs small enough for the AI model.
/// </summary>
public sealed class WindowsDocumentImaging : IDocumentImaging
{
    private readonly WindowsOcr _ocr = new();

    public async Task<int> PageCountAsync(string path, string? password, CancellationToken cancellationToken)
    {
        var document = await LoadAsync(path, password, cancellationToken);
        return (int)document.PageCount;
    }

    public async Task<IReadOnlyList<byte[]>> RenderPagesAsync(string path, string? password, IReadOnlyList<int> pages, int dpi, CancellationToken cancellationToken)
    {
        var document = await LoadAsync(path, password, cancellationToken);
        var pictures = new List<byte[]>();
        foreach (var number in pages)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (number < 1 || number > document.PageCount) throw new ArgumentException($"Page {number} does not exist; the document has {document.PageCount} pages");
            using var page = document.GetPage((uint)(number - 1));
            using var stream = new InMemoryRandomAccessStream();
            // Page sizes are in device-independent pixels (96 per inch); PNG is the default encoding.
            var options = new PdfPageRenderOptions { DestinationWidth = (uint)Math.Max(1, Math.Round(page.Size.Width * dpi / 96d)) };
            await page.RenderToStreamAsync(stream, options).AsTask(cancellationToken);
            using var copy = new MemoryStream();
            await stream.AsStreamForRead().CopyToAsync(copy, cancellationToken);
            pictures.Add(copy.ToArray());
        }
        return pictures;
    }

    public Task<OcrReading> ReadPictureAsync(byte[] picture, string? language, CancellationToken cancellationToken) =>
        _ocr.ReadPictureAsync(picture, language, cancellationToken);

    public byte[] ToJpeg(byte[] picture, int maxSide, int maxBytes)
    {
        using var input = new MemoryStream(picture);
        using var original = Image.FromStream(input);
        var side = maxSide;
        var quality = 85L;
        while (true)
        {
            var scale = Math.Min(1d, (double)side / Math.Max(original.Width, original.Height));
            using var resized = new Bitmap(Math.Max(1, (int)(original.Width * scale)), Math.Max(1, (int)(original.Height * scale)), PixelFormat.Format24bppRgb);
            using (var graphics = Graphics.FromImage(resized))
            {
                graphics.Clear(Color.White);
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.DrawImage(original, 0, 0, resized.Width, resized.Height);
            }
            using var output = new MemoryStream();
            var encoder = ImageCodecInfo.GetImageEncoders().First(codec => codec.FormatID == ImageFormat.Jpeg.Guid);
            using var parameters = new EncoderParameters(1);
            parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
            resized.Save(output, encoder, parameters);
            if (output.Length <= maxBytes || side <= 400) return output.ToArray();
            // Too large: lower the quality first, then the size.
            if (quality > 60) quality -= 15;
            else side = (int)(side * 0.8);
        }
    }

    private static async Task<PdfDocument> LoadAsync(string path, string? password, CancellationToken cancellationToken)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"File not found: {path}", path);
        try
        {
            // Loaded from memory: a document opened from the file keeps it locked until garbage
            // collection, and the task could not move or delete it afterwards.
            var bytes = await File.ReadAllBytesAsync(path, cancellationToken);
            var stream = new InMemoryRandomAccessStream();
            using (var writer = new DataWriter(stream))
            {
                writer.WriteBytes(bytes);
                await writer.StoreAsync().AsTask(cancellationToken);
                writer.DetachStream();
            }
            stream.Seek(0);
            return string.IsNullOrEmpty(password)
                ? await PdfDocument.LoadFromStreamAsync(stream).AsTask(cancellationToken)
                : await PdfDocument.LoadFromStreamAsync(stream, password).AsTask(cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException and not FileNotFoundException)
        {
            throw new InvalidOperationException($"{Path.GetFileName(path)} could not be opened as a PDF{(string.IsNullOrEmpty(password) ? " (is it protected with a password? use --password)" : " (wrong password?)")}: {exception.Message}");
        }
    }
}
