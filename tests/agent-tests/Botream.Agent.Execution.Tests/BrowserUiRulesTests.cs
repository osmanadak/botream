using Botream.Agent.Core.Models;
using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

public sealed class BrowserUiRulesTests
{
    private static BrowserUiNode[] Chain(params string[] controlTypes) => controlTypes.Select(type => new BrowserUiNode(type)).ToArray();

    [Theory]
    [InlineData("chrome", true)]
    [InlineData("MSEdge", true)]
    [InlineData("firefox.exe", true)]
    [InlineData("opera", true)]
    [InlineData("brave", true)]
    [InlineData("Vivaldi", true)]
    [InlineData("notepad", false)]
    [InlineData("chromedriver", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Recognizes_browser_processes(string? processName, bool expected) =>
        Assert.Equal(expected, BrowserUiRules.IsBrowserProcess(processName, BrowserUiRules.BrowserProcesses));

    [Fact]
    public void Captures_the_browsers_own_ui()
    {
        // The address bar, a button of a native dialog, a permission bubble.
        Assert.True(BrowserUiRules.IsBrowserUi(Chain("Edit", "Group", "ToolBar", "Pane", "Window")));
        Assert.True(BrowserUiRules.IsBrowserUi(Chain("Button", "Pane", "Window", "Window")));
        Assert.True(BrowserUiRules.IsBrowserUi(Chain("Window")));
    }

    [Fact]
    public void Leaves_page_content_to_the_extension()
    {
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("Document")));
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("Button", "Group", "Document", "Pane", "Window")));
        Assert.False(BrowserUiRules.IsBrowserUi([new("Hyperlink"), new("Document", "https://example.com/"), new("Pane"), new("Window")]));
    }

    [Fact]
    public void Captures_built_in_pages_the_extension_cannot_reach()
    {
        // The PDF viewer's toolbar is a page of the browser itself, inside the PDF's own document: the nearest document decides.
        BrowserUiNode[] pdfToolbar = [new("Button"), new("ToolBar"), new("Document", "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html"), new("Document", "https://example.com/report.pdf"), new("Window")];
        Assert.True(BrowserUiRules.IsBrowserUi(pdfToolbar));
        Assert.True(BrowserUiRules.IsBrowserUi([new("Button"), new("Document", "edge://settings/privacy"), new("Window")]));
    }

    [Fact]
    public void Lets_tab_strip_and_title_bar_clicks_through()
    {
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("TabItem", "Tab", "Pane", "Window")));
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("Button", "TabItem", "Tab", "Pane", "Window")));
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("Button", "Tab", "Pane", "Window")));
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("TitleBar", "Window")));
        Assert.False(BrowserUiRules.IsBrowserUi(Chain("Button", "TitleBar", "Window")));
        Assert.False(BrowserUiRules.IsBrowserUi([]));
    }

    [Theory]
    [InlineData(1, false)] // HTCLIENT
    [InlineData(0, false)] // HTNOWHERE
    [InlineData(-1, false)] // HTTRANSPARENT
    [InlineData(2, true)] // HTCAPTION
    [InlineData(8, true)] // HTMINBUTTON
    [InlineData(17, true)] // HTBOTTOMRIGHT
    [InlineData(20, true)] // HTCLOSE
    public void Frame_hits_are_not_captured(int hitTest, bool nonClient) => Assert.Equal(nonClient, BrowserUiRules.IsNonClientHit(hitTest));

    [Theory]
    [InlineData("chrome://settings", true)]
    [InlineData("CHROME-EXTENSION://abc/index.html", true)]
    [InlineData("moz-extension://abc/page.html", true)]
    [InlineData("https://example.com", false)]
    [InlineData("file:///C:/report.pdf", false)]
    [InlineData("about:blank", false)]
    [InlineData(null, false)]
    public void Tells_built_in_pages_from_web_pages(string? url, bool expected) => Assert.Equal(expected, BrowserUiRules.IsInternalPage(url));

    [Fact]
    public void Announces_the_web_technology_capability()
    {
        Assert.Equal("web-technology", AgentCapabilities.WebTechnology);
        Assert.Contains(AgentCapabilities.WebTechnology, AgentCapabilities.Always);
        Assert.Contains(AgentCapabilities.DesktopTechnology, AgentCapabilities.Always);
    }
}
