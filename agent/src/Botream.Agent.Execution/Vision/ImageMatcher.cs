namespace Botream.Agent.Execution.Vision;

/// <summary>A picture in shades of grey (0–255), row by row.</summary>
public sealed class GrayImage
{
    public GrayImage(int width, int height, float[] pixels)
    {
        if (width <= 0 || height <= 0) throw new ArgumentException("A picture needs a width and a height");
        if (pixels.Length != width * height) throw new ArgumentException("The pixels do not fit the size");
        Width = width;
        Height = height;
        Pixels = pixels;
    }

    public int Width { get; }

    public int Height { get; }

    public float[] Pixels { get; }

    /// <summary>From 32-bit BGRA pixels (as GDI captures the screen).</summary>
    public static GrayImage FromBgra(int width, int height, int[] bgra)
    {
        var pixels = new float[width * height];
        for (var i = 0; i < pixels.Length; i++)
        {
            var pixel = bgra[i];
            // ITU-R BT.601 luma.
            pixels[i] = 0.114f * (pixel & 0xFF) + 0.587f * ((pixel >> 8) & 0xFF) + 0.299f * ((pixel >> 16) & 0xFF);
        }
        return new GrayImage(width, height, pixels);
    }

    /// <summary>
    /// One pixel per <paramref name="factor"/>×<paramref name="factor"/> block, the average of a window
    /// twice that size around it: smooth enough that a picture that does not start on the block grid
    /// still looks the same when shrunk.
    /// </summary>
    public GrayImage Shrink(int factor)
    {
        if (factor <= 1) return this;
        var width = Width / factor;
        var height = Height / factor;
        if (width == 0 || height == 0) throw new ArgumentException($"The picture is too small to shrink {factor} times");
        var stride = Width + 1;
        var table = new double[stride * (Height + 1)];
        for (var y = 0; y < Height; y++)
        {
            double row = 0;
            for (var x = 0; x < Width; x++)
            {
                row += Pixels[y * Width + x];
                table[(y + 1) * stride + x + 1] = table[y * stride + x + 1] + row;
            }
        }
        var pixels = new float[width * height];
        var half = factor / 2;
        for (var y = 0; y < height; y++)
        {
            var top = Math.Max(0, y * factor - half);
            var bottom = Math.Min(Height, y * factor + factor + half);
            for (var x = 0; x < width; x++)
            {
                var left = Math.Max(0, x * factor - half);
                var right = Math.Min(Width, x * factor + factor + half);
                var sum = table[bottom * stride + right] - table[top * stride + right] - table[bottom * stride + left] + table[top * stride + left];
                pixels[y * width + x] = (float)(sum / ((bottom - top) * (right - left)));
            }
        }
        return new GrayImage(width, height, pixels);
    }
}

/// <summary>Where a picture was found: its top-left corner, size and how similar the spot is (0–1).</summary>
public sealed record ImageMatch(int X, int Y, int Width, int Height, double Score)
{
    public int CenterX => X + Width / 2;

    public int CenterY => Y + Height / 2;
}

/// <summary>
/// Finds a small picture (a button, an icon) in a larger one (the screen) by normalised
/// cross-correlation of brightness, which forgives small changes of contrast and brightness. The
/// search runs first on shrunk copies, then exactly around the best places, so a full screen takes
/// a few dozen milliseconds. The picture is not scaled: it must appear at the size it was captured.
/// </summary>
public static class ImageMatcher
{
    /// <summary>Places tried at full size, around each candidate of the shrunk search.</summary>
    private const int Candidates = 16;

    /// <summary>The best spot, or null when none reaches <paramref name="minScore"/> (0–1).</summary>
    public static ImageMatch? FindBest(GrayImage haystack, GrayImage needle, double minScore)
    {
        var best = Find(haystack, needle, ShrinkFactor(needle));
        // Fine detail (small text) can get lost when shrunk four times: look again at half size.
        if ((best is null || best.Score < minScore) && ShrinkFactor(needle) == 4)
        {
            var finer = Find(haystack, needle, 2);
            if (finer is not null && (best is null || finer.Score > best.Score)) best = finer;
        }
        return best is not null && best.Score >= minScore ? best : null;
    }

    /// <summary>The most similar spot, whatever its score; null when the picture is larger than the screen.</summary>
    public static ImageMatch? Find(GrayImage haystack, GrayImage needle) => Find(haystack, needle, ShrinkFactor(needle));

    private static ImageMatch? Find(GrayImage haystack, GrayImage needle, int factor)
    {
        if (needle.Width > haystack.Width || needle.Height > haystack.Height) return null;
        if (factor == 1) return Search(haystack, needle, 0, 0, haystack.Width - needle.Width, haystack.Height - needle.Height);

        var smallHaystack = haystack.Shrink(factor);
        var smallNeedle = needle.Shrink(factor);
        var coarse = Candidates_(smallHaystack, smallNeedle, Candidates, Math.Max(1, Math.Min(smallNeedle.Width, smallNeedle.Height) / 2));
        ImageMatch? best = null;
        foreach (var (x, y) in coarse)
        {
            var margin = factor * 2;
            var match = Search(
                haystack,
                needle,
                Math.Max(0, x * factor - margin),
                Math.Max(0, y * factor - margin),
                Math.Min(haystack.Width - needle.Width, x * factor + margin),
                Math.Min(haystack.Height - needle.Height, y * factor + margin));
            if (match is not null && (best is null || match.Score > best.Score)) best = match;
        }
        return best;
    }

    /// <summary>Shrinking keeps at least 6 pixels per side and 48 pixels in all.</summary>
    private static int ShrinkFactor(GrayImage needle)
    {
        foreach (var factor in new[] { 4, 2 })
        {
            if (needle.Width / factor >= 6 && needle.Height / factor >= 6 && needle.Width / factor * (needle.Height / factor) >= 48) return factor;
        }
        return 1;
    }

    /// <summary>The best scoring places of a full search, at least <paramref name="spacing"/> apart.</summary>
    private static List<(int X, int Y)> Candidates_(GrayImage haystack, GrayImage needle, int count, int spacing)
    {
        var scores = Scores(haystack, needle, 0, 0, haystack.Width - needle.Width, haystack.Height - needle.Height);
        var width = haystack.Width - needle.Width + 1;
        var order = Enumerable.Range(0, scores.Length).OrderByDescending(index => scores[index]);
        var chosen = new List<(int X, int Y)>(count);
        foreach (var index in order)
        {
            var (x, y) = (index % width, index / width);
            if (chosen.Any(place => Math.Abs(place.X - x) < spacing && Math.Abs(place.Y - y) < spacing)) continue;
            chosen.Add((x, y));
            if (chosen.Count == count) break;
        }
        return chosen;
    }

    private static ImageMatch? Search(GrayImage haystack, GrayImage needle, int left, int top, int right, int bottom)
    {
        if (right < left || bottom < top) return null;
        var scores = Scores(haystack, needle, left, top, right, bottom);
        var width = right - left + 1;
        var bestIndex = 0;
        for (var i = 1; i < scores.Length; i++) if (scores[i] > scores[bestIndex]) bestIndex = i;
        return new ImageMatch(left + bestIndex % width, top + bestIndex / width, needle.Width, needle.Height, Math.Clamp(scores[bestIndex], 0, 1));
    }

    /// <summary>The normalised cross-correlation of the needle at every top-left corner in the rectangle (inclusive).</summary>
    private static double[] Scores(GrayImage haystack, GrayImage needle, int left, int top, int right, int bottom)
    {
        var n = needle.Width * needle.Height;
        var mean = needle.Pixels.Average();
        var centred = new float[n];
        double needleEnergy = 0;
        for (var i = 0; i < n; i++)
        {
            centred[i] = (float)(needle.Pixels[i] - mean);
            needleEnergy += centred[i] * centred[i];
        }
        var (sum, squares) = Integrals(haystack);
        var stride = haystack.Width + 1;
        var width = right - left + 1;
        var height = bottom - top + 1;
        var scores = new double[width * height];
        var flatNeedle = needleEnergy < 1e-3 * n;

        Parallel.For(0, height, row =>
        {
            var y = top + row;
            for (var column = 0; column < width; column++)
            {
                var x = left + column;
                double Area(double[] table) =>
                    table[(y + needle.Height) * stride + x + needle.Width] - table[y * stride + x + needle.Width] - table[(y + needle.Height) * stride + x] + table[y * stride + x];
                var regionSum = Area(sum);
                var regionEnergy = Area(squares) - regionSum * regionSum / n;
                var flatRegion = regionEnergy < 1e-3 * n;
                double score;
                if (flatNeedle || flatRegion)
                {
                    // A plain area has no pattern to correlate: compare the brightness instead.
                    score = flatNeedle && flatRegion ? 1 - Math.Abs(regionSum / n - mean) / 255 : 0;
                }
                else
                {
                    double dot = 0;
                    for (var ny = 0; ny < needle.Height; ny++)
                    {
                        var hayRow = (y + ny) * haystack.Width + x;
                        var needleRow = ny * needle.Width;
                        for (var nx = 0; nx < needle.Width; nx++) dot += haystack.Pixels[hayRow + nx] * centred[needleRow + nx];
                    }
                    score = dot / Math.Sqrt(needleEnergy * regionEnergy);
                }
                scores[row * width + column] = score;
            }
        });
        return scores;
    }

    /// <summary>Summed-area tables of the pixels and of their squares ((width+1)×(height+1)).</summary>
    private static (double[] Sum, double[] Squares) Integrals(GrayImage image)
    {
        var stride = image.Width + 1;
        var sum = new double[stride * (image.Height + 1)];
        var squares = new double[sum.Length];
        for (var y = 0; y < image.Height; y++)
        {
            double rowSum = 0, rowSquares = 0;
            for (var x = 0; x < image.Width; x++)
            {
                double value = image.Pixels[y * image.Width + x];
                rowSum += value;
                rowSquares += value * value;
                sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + rowSum;
                squares[(y + 1) * stride + x + 1] = squares[y * stride + x + 1] + rowSquares;
            }
        }
        return (sum, squares);
    }
}
