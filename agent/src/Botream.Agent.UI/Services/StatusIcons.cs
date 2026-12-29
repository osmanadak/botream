using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Botream.Agent.Hosting;

namespace Botream.Agent.UI.Services;

/// <summary>
/// The Botream mark (embedded logo image) with a status dot, composed at runtime so every
/// connection state has its own tray icon without shipping one image per state.
/// </summary>
public static class StatusIcons
{
    private static readonly Dictionary<ConnectionState, Icon> Cache = [];
    private static readonly Lazy<Bitmap> Mark = new(LoadMark);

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
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.Clear(System.Drawing.Color.Transparent);
            graphics.DrawImage(Mark.Value, new Rectangle(0, 0, size, size));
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

    private static Bitmap LoadMark()
    {
        using var stream = typeof(StatusIcons).Assembly.GetManifestResourceStream("Botream.Agent.UI.logo-mark.png")
            ?? throw new InvalidOperationException("The logo resource is missing from the assembly.");
        // Copied so the bitmap does not depend on the stream staying open.
        using var image = Image.FromStream(stream);
        return new Bitmap(image);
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
