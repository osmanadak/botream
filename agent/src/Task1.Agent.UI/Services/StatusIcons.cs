using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Task1.Agent.Hosting;

namespace Task1.Agent.UI.Services;

/// <summary>
/// The Task1 mark (indigo tile with a play glyph) with a status dot, drawn at runtime so every
/// connection state has its own tray icon without shipping image files.
/// </summary>
public static class StatusIcons
{
    private static readonly Dictionary<ConnectionState, Icon> Cache = [];

    public static System.Drawing.Color DotColor(ConnectionState state) => state switch
    {
        ConnectionState.Connected => System.Drawing.Color.FromArgb(0x16, 0xA3, 0x4A),
        ConnectionState.Connecting or ConnectionState.AwaitingApproval => System.Drawing.Color.FromArgb(0xD9, 0x77, 0x06),
        ConnectionState.Disconnected or ConnectionState.Refused => System.Drawing.Color.FromArgb(0xDC, 0x26, 0x26),
        _ => System.Drawing.Color.FromArgb(0x9C, 0xA3, 0xAF),
    };

    /// <summary>
    /// A new icon for the state. Always a copy: the tray icon disposes the icon it is replacing,
    /// so handing out the cached instance would crash the next time that state comes back.
    /// </summary>
    public static Icon For(ConnectionState state)
    {
        lock (Cache)
        {
            if (!Cache.TryGetValue(state, out var icon)) Cache[state] = icon = Draw(DotColor(state));
            return (Icon)icon.Clone();
        }
    }

    /// <summary>The plain mark for window title bars.</summary>
    public static ImageSource WindowIcon { get; } = ToImageSource(Draw(null));

    private static Icon Draw(System.Drawing.Color? dot)
    {
        const int size = 64;
        using var bitmap = new Bitmap(size, size);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.Clear(System.Drawing.Color.Transparent);
            using (var tile = RoundedRectangle(new RectangleF(4, 4, 56, 56), 14))
            using (var fill = new SolidBrush(System.Drawing.Color.FromArgb(0x4F, 0x46, 0xE5)))
            {
                graphics.FillPath(fill, tile);
            }
            using (var glyph = new SolidBrush(System.Drawing.Color.White))
            {
                graphics.FillPolygon(glyph, [new PointF(25, 19), new PointF(45, 32), new PointF(25, 45)]);
            }
            if (dot is { } color)
            {
                using var ring = new SolidBrush(System.Drawing.Color.White);
                using var fill = new SolidBrush(color);
                graphics.FillEllipse(ring, 34, 34, 30, 30);
                graphics.FillEllipse(fill, 38, 38, 22, 22);
            }
        }
        var handle = bitmap.GetHicon();
        try
        {
            return (Icon)Icon.FromHandle(handle).Clone();
        }
        finally
        {
            DestroyIcon(handle);
        }
    }

    private static GraphicsPath RoundedRectangle(RectangleF bounds, float radius)
    {
        var path = new GraphicsPath();
        var diameter = radius * 2;
        path.AddArc(bounds.X, bounds.Y, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Y, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static ImageSource ToImageSource(Icon icon)
    {
        var source = Imaging.CreateBitmapSourceFromHIcon(icon.Handle, System.Windows.Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
        source.Freeze();
        return source;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr handle);
}
