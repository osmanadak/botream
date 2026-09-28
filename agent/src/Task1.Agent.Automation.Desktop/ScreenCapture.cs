using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using Task1.Agent.Core.Interfaces;

namespace Task1.Agent.Automation.Desktop;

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

    public static ScreenSnapshot Capture(Rectangle bounds)
    {
        if (bounds.Width <= 0 || bounds.Height <= 0) throw new ArgumentException($"The area to watch is empty ({bounds.Width}x{bounds.Height})");
        using var bitmap = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
        }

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
