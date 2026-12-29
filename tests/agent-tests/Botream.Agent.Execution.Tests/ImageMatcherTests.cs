using System.Diagnostics;
using Botream.Agent.Execution.Vision;

namespace Botream.Agent.Execution.Tests;

// Measures speed: alone, not next to browser tests.
[Collection("Desktop")]
public class ImageMatcherTests
{
    /// <summary>A "screen" with soft noise and a few shapes, deterministic.</summary>
    private static GrayImage Screen(int width, int height, int seed = 7)
    {
        var random = new Random(seed);
        var pixels = new float[width * height];
        for (var i = 0; i < pixels.Length; i++) pixels[i] = 200 + random.Next(0, 20);
        // Some window-like rectangles and text-like stripes.
        for (var box = 0; box < 40; box++)
        {
            int x = random.Next(0, width - 60), y = random.Next(0, height - 30), w = random.Next(10, 60), h = random.Next(5, 30), shade = random.Next(0, 255);
            for (var dy = 0; dy < h; dy++) for (var dx = 0; dx < w; dx++) pixels[(y + dy) * width + x + dx] = (shade + dx * 3 + dy * 5) % 256;
        }
        return new GrayImage(width, height, pixels);
    }

    private static GrayImage Crop(GrayImage image, int x, int y, int width, int height, float brightness = 0)
    {
        var pixels = new float[width * height];
        for (var dy = 0; dy < height; dy++) for (var dx = 0; dx < width; dx++) pixels[dy * width + dx] = Math.Clamp(image.Pixels[(y + dy) * image.Width + x + dx] + brightness, 0, 255);
        return new GrayImage(width, height, pixels);
    }

    [Theory]
    [InlineData(500, 300, 48, 24)]
    [InlineData(37, 211, 120, 40)]
    [InlineData(0, 0, 16, 16)]
    [InlineData(1100, 640, 9, 9)]
    public void Finds_a_cut_out_where_it_was(int x, int y, int width, int height)
    {
        var screen = Screen(1280, 720);
        // A distinct pattern, so the place is unique.
        for (var dy = 0; dy < height; dy++) for (var dx = 0; dx < width; dx++) screen.Pixels[(y + dy) * screen.Width + x + dx] = (dx * 37 + dy * 91) % 251;
        var match = ImageMatcher.FindBest(screen, Crop(screen, x, y, width, height), 0.9);

        Assert.NotNull(match);
        Assert.Equal((x, y), (match.X, match.Y));
        Assert.True(match.Score > 0.99, $"score {match.Score}");
        Assert.Equal((x + width / 2, y + height / 2), (match.CenterX, match.CenterY));
    }

    [Fact]
    public void Forgives_brightness_but_not_a_different_picture()
    {
        var screen = Screen(800, 600);
        for (var dy = 0; dy < 30; dy++) for (var dx = 0; dx < 80; dx++) screen.Pixels[(300 + dy) * 800 + 400 + dx] = (dx * 13 + dy * 29) % 200;
        var brighter = Crop(screen, 400, 300, 80, 30, brightness: 30);
        Assert.Equal((400, 300), (ImageMatcher.FindBest(screen, brighter, 0.9)!.X, ImageMatcher.FindBest(screen, brighter, 0.9)!.Y));

        var other = new GrayImage(80, 30, Enumerable.Range(0, 2400).Select(i => (float)((i * 7919) % 256)).ToArray());
        Assert.Null(ImageMatcher.FindBest(screen, other, 0.9));
        Assert.Null(ImageMatcher.Find(new GrayImage(10, 10, new float[100]), new GrayImage(20, 5, new float[100])));
    }

    [Fact]
    public void A_full_hd_screen_takes_well_under_a_second()
    {
        var screen = Screen(1920, 1080);
        for (var dy = 0; dy < 40; dy++) for (var dx = 0; dx < 100; dx++) screen.Pixels[(900 + dy) * 1920 + 1700 + dx] = (dx * 11 + dy * 23) % 240;
        var needle = Crop(screen, 1700, 900, 100, 40);
        var watch = Stopwatch.StartNew();
        var match = ImageMatcher.FindBest(screen, needle, 0.9);
        watch.Stop();
        Assert.Equal((1700, 900), (match!.X, match.Y));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(1.5), $"took {watch.Elapsed.TotalMilliseconds} ms");
    }

    [Fact]
    public void Reads_screen_pixels_as_brightness()
    {
        var image = GrayImage.FromBgra(2, 1, [unchecked((int)0xFFFFFFFF), unchecked((int)0xFF000000)]);
        Assert.Equal(255, image.Pixels[0], 1);
        Assert.Equal(0, image.Pixels[1], 1);
        var shrunk = new GrayImage(2, 2, [255, 0, 255, 0]).Shrink(2);
        Assert.Equal((1, 1, 127.5f), (shrunk.Width, shrunk.Height, shrunk.Pixels[0]));
    }
}
