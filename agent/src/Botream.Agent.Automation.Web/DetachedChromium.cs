using System.Diagnostics;
using Microsoft.Playwright;
using Microsoft.Win32;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Web;

/// <summary>
/// Starts a visible Chrome or Edge as an independent process and connects Playwright to it over
/// the DevTools protocol. Browsers that Playwright launches itself are killed when the task run
/// ends; these stay open until the task closes them (<c>browser --action:close</c>) or the user does.
/// Each one gets a fresh profile, as Playwright's own launches do.
/// </summary>
internal static class DetachedChromium
{
    private static readonly TimeSpan StartTimeout = TimeSpan.FromSeconds(30);

    /// <summary>%LOCALAPPDATA%\Botream\browser-profiles: one folder per browser started.</summary>
    private static string ProfilesRoot =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream", "browser-profiles");

    public static async Task<IBrowser> LaunchAsync(IPlaywright playwright, BrowserKind kind, CancellationToken cancellationToken)
    {
        var executable = ExecutablePath(kind) ?? throw new InvalidOperationException($"{kind} is not installed on this agent");
        DeleteUnusedProfiles();
        var profile = Directory.CreateDirectory(Path.Combine(ProfilesRoot, Guid.NewGuid().ToString("N"))).FullName;

        var start = new ProcessStartInfo(executable) { UseShellExecute = false };
        // Port 0: the browser picks a free port and writes it to DevToolsActivePort in the profile.
        foreach (var argument in new[] { "--remote-debugging-port=0", $"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check", "about:blank" })
        {
            start.ArgumentList.Add(argument);
        }
        using var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {kind}");

        var port = await WaitForPortAsync(profile, process, cancellationToken);
        var browser = await playwright.Chromium.ConnectOverCDPAsync($"http://127.0.0.1:{port}");
        return browser;
    }

    /// <summary>Closes the whole browser (all its windows), as <c>browser --action:close</c> asks.</summary>
    public static async Task CloseAsync(IBrowser browser)
    {
        try
        {
            var session = await browser.NewBrowserCDPSessionAsync();
            await session.SendAsync("Browser.close");
        }
        catch (PlaywrightException)
        {
            // Already closed by the user.
        }
    }

    /// <summary>The DevTools ports of the browsers started here that are still running.</summary>
    public static IReadOnlyList<int> RunningPorts()
    {
        if (!Directory.Exists(ProfilesRoot)) return [];
        var ports = new List<int>();
        foreach (var folder in Directory.EnumerateDirectories(ProfilesRoot))
        {
            try
            {
                if (!IsInUse(folder)) continue;
                var firstLine = File.ReadLines(Path.Combine(folder, "DevToolsActivePort")).FirstOrDefault();
                if (int.TryParse(firstLine, out var port) && port > 0) ports.Add(port);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                // Starting up or closing.
            }
        }
        return ports;
    }

    private static async Task<int> WaitForPortAsync(string profile, Process process, CancellationToken cancellationToken)
    {
        var portFile = Path.Combine(profile, "DevToolsActivePort");
        var deadline = DateTime.UtcNow + StartTimeout;
        while (DateTime.UtcNow < deadline)
        {
            if (File.Exists(portFile))
            {
                try
                {
                    var firstLine = File.ReadLines(portFile).FirstOrDefault();
                    if (int.TryParse(firstLine, out var port) && port > 0) return port;
                }
                catch (IOException)
                {
                    // Still being written.
                }
            }
            if (process.HasExited && process.ExitCode != 0) throw new InvalidOperationException($"The browser exited during start-up (code {process.ExitCode})");
            await Task.Delay(100, cancellationToken);
        }
        throw new InvalidOperationException("The browser did not open its automation port in time");
    }

    /// <summary>
    /// Deletes the profiles of browsers that are no longer running. A running Chrome/Edge keeps
    /// the profile's <c>lockfile</c> open, so a profile is only touched when that file can be opened
    /// exclusively (or is gone). Recent profiles are kept: the browser may still be starting.
    /// </summary>
    private static void DeleteUnusedProfiles()
    {
        if (!Directory.Exists(ProfilesRoot)) return;
        foreach (var folder in Directory.EnumerateDirectories(ProfilesRoot))
        {
            try
            {
                if (Directory.GetCreationTimeUtc(folder) > DateTime.UtcNow.AddMinutes(-5) || IsInUse(folder)) continue;
                Directory.Delete(folder, recursive: true);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                // Opened again meanwhile, or a file is held by another program; try next time.
            }
        }
    }

    private static bool IsInUse(string profile)
    {
        var lockFile = Path.Combine(profile, "lockfile");
        if (!File.Exists(lockFile)) return false;
        try
        {
            using var stream = File.Open(lockFile, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            return false;
        }
        catch (IOException)
        {
            return true;
        }
    }

    /// <summary>The installed chrome.exe / msedge.exe (App Paths registration, then the usual folders).</summary>
    private static string? ExecutablePath(BrowserKind kind)
    {
        var (exe, folders) = kind == BrowserKind.Chrome
            ? ("chrome.exe", new[] { @"Google\Chrome\Application" })
            : ("msedge.exe", new[] { @"Microsoft\Edge\Application" });
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using var key = hive.OpenSubKey($@"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe}");
            if (key?.GetValue(null) is string registered && File.Exists(registered.Trim('"'))) return registered.Trim('"');
        }
        var roots = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        };
        return roots.SelectMany(root => folders.Select(folder => Path.Combine(root, folder, exe))).FirstOrDefault(File.Exists);
    }
}
