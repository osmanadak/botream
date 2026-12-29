using Microsoft.Win32;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Web;

/// <summary>Finds the Windows default browser (the user's http handler).</summary>
public static class DefaultBrowser
{
    private const string UserChoiceKey = @"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice";

    /// <summary>The default browser, or null when it is not one we can automate.</summary>
    public static BrowserKind? Detect()
    {
        using var key = Registry.CurrentUser.OpenSubKey(UserChoiceKey);
        return FromProgId(key?.GetValue("ProgId") as string);
    }

    /// <summary>Maps a Windows ProgId (e.g. <c>ChromeHTML</c>, <c>MSEdgeHTM</c>, <c>FirefoxURL-308046B0AF4A39CB</c>).</summary>
    public static BrowserKind? FromProgId(string? progId) => progId switch
    {
        null => null,
        _ when progId.StartsWith("ChromeHTML", StringComparison.OrdinalIgnoreCase) => BrowserKind.Chrome,
        _ when progId.StartsWith("MSEdge", StringComparison.OrdinalIgnoreCase) => BrowserKind.Edge,
        _ when progId.StartsWith("Firefox", StringComparison.OrdinalIgnoreCase) => BrowserKind.Firefox,
        _ => null,
    };
}
