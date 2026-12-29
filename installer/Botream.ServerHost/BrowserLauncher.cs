using System.Diagnostics;

namespace Botream.ServerHost;

/// <summary>
/// Opens Botream in the default browser once the freshly started service answers, so the setup
/// wizard shows instead of a "cannot connect" page while Node is still starting.
/// </summary>
public static class BrowserLauncher
{
    private static readonly TimeSpan WaitAtMost = TimeSpan.FromSeconds(90);

    public static async Task OpenWhenReadyAsync(int port)
    {
        var url = $"http://localhost:{port}/";
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
        var deadline = DateTime.UtcNow + WaitAtMost;
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                // Answered both in setup mode and by the configured server.
                using var response = await http.GetAsync($"{url}api/setup/status");
                if (response.IsSuccessStatusCode) break;
            }
            catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
            {
                // Not listening yet.
            }
            await Task.Delay(TimeSpan.FromSeconds(1));
        }
        // Open it anyway after the wait: the page shows the problem better than nothing does.
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })?.Dispose();
    }
}
