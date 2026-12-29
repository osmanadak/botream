using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;

namespace Botream.Agent.Automation.Desktop;

/// <summary>A JPEG of a screen area with where the captured element is in it (image pixels).</summary>
public sealed record ElementScreenshotImage(string DataUrl, int Width, int Height, Rectangle Highlight);

/// <summary>
/// The window a desktop element was captured in, as the IDE shows it next to the element's
/// object properties (the element is marked there, not painted into the picture).
/// </summary>
public static class ElementScreenshot
{
    private const int MaxWidth = 1600;
    private const long JpegQuality = 75L;

    /// <summary>Null when the area is empty or off screen. Recordings ask for smaller pictures (they carry many).</summary>
    public static ElementScreenshotImage? Take(Rectangle area, Rectangle element, int maxWidth = MaxWidth, long quality = JpegQuality)
    {
        var visible = Rectangle.Intersect(area, ScreenCapture.VirtualScreen());
        if (visible.Width <= 0 || visible.Height <= 0) return null;
        var (picture, scale) = Jpeg(visible, maxWidth, quality);

        var inArea = Rectangle.Intersect(element, visible);
        var highlight = inArea.IsEmpty
            ? Rectangle.Empty
            : new Rectangle(
                (int)Math.Round((inArea.X - visible.X) * scale),
                (int)Math.Round((inArea.Y - visible.Y) * scale),
                (int)Math.Round(inArea.Width * scale),
                (int)Math.Round(inArea.Height * scale));
        return new ElementScreenshotImage("data:image/jpeg;base64," + Convert.ToBase64String(picture.Jpeg), picture.Width, picture.Height, highlight);
    }

    /// <summary>The screen area as a JPEG at most <paramref name="maxWidth"/> wide, with the scale applied.</summary>
    internal static (ScreenPicture Picture, double Scale) Jpeg(Rectangle visible, int maxWidth = MaxWidth, long quality = JpegQuality)
    {
        using var bitmap = new Bitmap(visible.Width, visible.Height, PixelFormat.Format24bppRgb);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.CopyFromScreen(visible.Location, Point.Empty, visible.Size, CopyPixelOperation.SourceCopy);
        }

        var scale = Math.Min(1d, (double)maxWidth / visible.Width);
        var width = Math.Max(1, (int)Math.Round(visible.Width * scale));
        var height = Math.Max(1, (int)Math.Round(visible.Height * scale));
        using var scaled = scale < 1 ? Resize(bitmap, width, height) : null;

        using var stream = new MemoryStream();
        var encoder = ImageCodecInfo.GetImageEncoders().First(codec => codec.FormatID == ImageFormat.Jpeg.Guid);
        using var parameters = new EncoderParameters(1);
        parameters.Param[0] = new EncoderParameter(Encoder.Quality, quality);
        (scaled ?? bitmap).Save(stream, encoder, parameters);
        return (new ScreenPicture(stream.ToArray(), width, height), scale);
    }

    private static Bitmap Resize(Bitmap source, int width, int height)
    {
        var result = new Bitmap(width, height, PixelFormat.Format24bppRgb);
        using var graphics = Graphics.FromImage(result);
        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
        graphics.DrawImage(source, 0, 0, width, height);
        return result;
    }
}

/// <summary>The whole screen (all monitors) as a JPEG, for the picture kept with a failed run.</summary>
public sealed class GdiScreenPictureTaker : IScreenPictureTaker
{
    public ScreenPicture? TakeScreen()
    {
        var screen = ScreenCapture.VirtualScreen();
        if (screen.Width <= 0 || screen.Height <= 0) return null;
        return ElementScreenshot.Jpeg(screen).Picture;
    }
}
