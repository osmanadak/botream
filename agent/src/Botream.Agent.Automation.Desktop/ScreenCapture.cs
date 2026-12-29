using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Desktop;

/// <summary>Reads screen pixels (GDI) for <c>wait --type:screenchange</c>.</summary>
internal static class ScreenCapture
{
    private const int SmXVirtualScreen = 76;
    private const int SmYVirtualScreen = 77;
    private const int SmCxVirtualScreen = 78;
    private const int SmCyVirtualScreen = 79;

    /// <summary>All monitors together, in screen coordinates.</summary>
    public static Rectangle VirtualScreen() => new(
        GetSystemMetrics(SmXVirtualScreen),
        GetSystemMetrics(SmYVirtualScreen),
        GetSystemMetrics(SmCxVirtualScreen),
        GetSystemMetrics(SmCyVirtualScreen));

    /// <summary>Saves the screen area as a picture; the file extension picks the format (.png, .jpg/.jpeg, .bmp).</summary>
    public static void Save(Rectangle bounds, string path)
    {
        var format = Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".png" => ImageFormat.Png,
            ".jpg" or ".jpeg" => ImageFormat.Jpeg,
            ".bmp" => ImageFormat.Bmp,
            var other => throw new ArgumentException($"Screenshots are saved as .png, .jpg or .bmp, not '{other}'"),
        };
        using var bitmap = Grab(bounds);
        var folder = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
        bitmap.Save(path, format);
    }

    private static Bitmap Grab(Rectangle bounds)
    {
        if (bounds.Width <= 0 || bounds.Height <= 0) throw new ArgumentException($"The screen area is empty ({bounds.Width}x{bounds.Height})");
        var bitmap = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
        using var graphics = Graphics.FromImage(bitmap);
        graphics.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
        return bitmap;
    }

    public static ScreenSnapshot Capture(Rectangle bounds)
    {
        using var bitmap = Grab(bounds);

        var data = bitmap.LockBits(new Rectangle(Point.Empty, bounds.Size), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            var pixels = new int[bounds.Width * bounds.Height];
            for (var row = 0; row < bounds.Height; row++)
            {
                Marshal.Copy(data.Scan0 + row * data.Stride, pixels, row * bounds.Width, bounds.Width);
            }
            return new ScreenSnapshot(bounds.Width, bounds.Height, pixels);
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);
}
