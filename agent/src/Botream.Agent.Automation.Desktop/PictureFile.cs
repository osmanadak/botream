using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Desktop;

/// <summary>Pictures (PNG, JPEG, BMP, GIF) as screen pixels, e.g. the picture <c>image</c> looks for.</summary>
public static class PictureFile
{
    public static ScreenSnapshot Load(string path)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"Picture not found: {path}", path);
        return Decode(File.ReadAllBytes(path));
    }

    public static ScreenSnapshot Decode(byte[] data)
    {
        using var stream = new MemoryStream(data);
        Bitmap source;
        try
        {
            source = new Bitmap(stream);
        }
        catch (ArgumentException)
        {
            throw new InvalidOperationException("The picture cannot be read (use .png, .jpg, .bmp or .gif)");
        }
        using (source)
        using (var bitmap = new Bitmap(source.Width, source.Height, PixelFormat.Format32bppArgb))
        {
            using (var graphics = Graphics.FromImage(bitmap)) graphics.DrawImage(source, 0, 0, source.Width, source.Height);
            var data32 = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                var pixels = new int[bitmap.Width * bitmap.Height];
                for (var row = 0; row < bitmap.Height; row++) Marshal.Copy(data32.Scan0 + row * data32.Stride, pixels, row * bitmap.Width, bitmap.Width);
                return new ScreenSnapshot(bitmap.Width, bitmap.Height, pixels);
            }
            finally
            {
                bitmap.UnlockBits(data32);
            }
        }
    }

    /// <summary>A screen area (screen pixels) as a PNG: the picture an <c>image</c> command looks for.</summary>
    public static byte[] CaptureScreenPng(int x, int y, int width, int height) =>
        ToPng(ScreenCapture.Capture(new Rectangle(x, y, width, height)));

    /// <summary>Screen pixels as a PNG (what the editor stores when an area is marked as a picture).</summary>
    public static byte[] ToPng(ScreenSnapshot snapshot)
    {
        using var bitmap = new Bitmap(snapshot.Width, snapshot.Height, PixelFormat.Format32bppArgb);
        var data = bitmap.LockBits(new Rectangle(0, 0, snapshot.Width, snapshot.Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            for (var row = 0; row < snapshot.Height; row++) Marshal.Copy(snapshot.Pixels, row * snapshot.Width, data.Scan0 + row * data.Stride, snapshot.Width);
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        return stream.ToArray();
    }
}
