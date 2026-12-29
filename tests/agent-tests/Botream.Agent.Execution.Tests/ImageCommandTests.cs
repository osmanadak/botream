using Botream.Agent.Automation.Desktop;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public class ImageCommandTests
{
    private const string PictureId = "4f1d2c3b-aaaa-4bbb-8ccc-123456789abc";

    /// <summary>A 400×300 "screen" with a distinct 40×20 button at (250, 120).</summary>
    internal static ScreenSnapshot Screen(bool withButton = true)
    {
        var pixels = new int[400 * 300];
        for (var i = 0; i < pixels.Length; i++) pixels[i] = unchecked((int)0xFFE0E0E0) + (i % 7);
        if (withButton)
        {
            for (var y = 0; y < 20; y++) for (var x = 0; x < 40; x++) pixels[(120 + y) * 400 + 250 + x] = unchecked((int)0xFF000000) | ((x * 37 + y * 91) % 251 * 0x010101);
        }
        return new ScreenSnapshot(400, 300, pixels);
    }

    internal static ScreenSnapshot Button()
    {
        var screen = Screen();
        var pixels = new int[40 * 20];
        for (var y = 0; y < 20; y++) Array.Copy(screen.Pixels, (120 + y) * 400 + 250, pixels, y * 40, 40);
        return new ScreenSnapshot(40, 20, pixels);
    }

    private static async Task<(ExecutionResult Result, TaskExecutionContext Context, DesktopCommandsTests.FakeDesktop Desktop)> Run(DesktopCommandsTests.FakeDesktop desktop, params CommandNode[] commands)
    {
        var context = new TaskExecutionContext(new CollectingSink()) { Pictures = new Dictionary<string, byte[]> { [PictureId] = PictureFile.ToPng(Button()) } };
        var result = await CreateEngine(new ImageExecutor(desktop)).RunAsync(commands, context, CancellationToken.None);
        return (result, context, desktop);
    }

    [Fact]
    public async Task Finds_the_marked_picture_and_clicks_its_centre()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(Screen());
        var (result, context, _) = await Run(desktop,
            Cmd("image", P("action", "find"), P("image", PictureId), P("output", "pos")),
            Cmd("image", P("action", "click"), P("image", PictureId), P("window", "Citrix*"), P("offsetx", "5")),
            Cmd("image", P("action", "exists"), P("image", PictureId), P("output", "there")));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        var pos = (IDictionary<string, object?>)context.GetVariable("pos")!;
        Assert.Equal((true, 250m, 120m, 270m, 130m), ((bool)pos["Found"]!, (decimal)pos["X"]!, (decimal)pos["Y"]!, (decimal)pos["CenterX"]!, (decimal)pos["CenterY"]!));
        Assert.True((decimal)pos["Similarity"]! > 99);
        var (window, request) = Assert.Single(desktop.Mouse);
        Assert.Equal("Citrix*", window!.Title);
        Assert.Equal(new MouseRequest(MouseAction.Click, 275, 130), request);
        Assert.Equal(true, context.GetVariable("there"));
    }

    [Fact]
    public async Task Reports_a_missing_picture_or_fails_when_it_must_act_on_it()
    {
        var desktop = new DesktopCommandsTests.FakeDesktop();
        desktop.Screens.Enqueue(Screen(withButton: false));
        var (found, context, _) = await Run(desktop,
            Cmd("image", P("action", "find"), P("image", PictureId), P("timeout", "0"), P("output", "pos")),
            Cmd("image", P("action", "exists"), P("image", PictureId), P("output", "there")),
            Cmd("image", P("action", "waitvanish"), P("image", PictureId)));
        Assert.Equal(ExecutionStatus.Completed, found.Status);
        Assert.Equal(false, ((IDictionary<string, object?>)context.GetVariable("pos")!)["Found"]);
        Assert.Equal(false, context.GetVariable("there"));

        var (click, _, _) = await Run(desktop, Cmd("image", P("action", "doubleclick"), P("image", PictureId), P("timeout", "0.3")));
        Assert.Contains("The picture was not found on the screen within 0.3 s", click.Error!.Message);

        var (unknown, _, _) = await Run(desktop, Cmd("image", P("action", "find"), P("image", "0fd5eddb-93ac-4114-b6d2-6cd4585a3e2c"), P("output", "x")));
        Assert.Contains("was not sent with the run", unknown.Error!.Message);
    }

    [Fact]
    public async Task Reads_the_picture_from_a_file_and_waits_for_it_to_vanish()
    {
        var file = Path.Combine(Path.GetTempPath(), $"botream-button-{Guid.NewGuid():N}.png");
        await File.WriteAllBytesAsync(file, PictureFile.ToPng(Button()));
        try
        {
            var desktop = new DesktopCommandsTests.FakeDesktop();
            // The button is there twice, then gone.
            desktop.Screens.Enqueue(Screen());
            desktop.Screens.Enqueue(Screen());
            desktop.Screens.Enqueue(Screen(withButton: false));
            var (result, _, _) = await Run(desktop, Cmd("image", P("action", "waitvanish"), P("image", file), P("timeout", "5")));
            Assert.Equal(ExecutionStatus.Completed, result.Status);

            var stays = new DesktopCommandsTests.FakeDesktop();
            stays.Screens.Enqueue(Screen());
            var (stuck, _, _) = await Run(stays, Cmd("image", P("action", "waitvanish"), P("image", file), P("timeout", "0.4")));
            Assert.Contains("still on the screen", stuck.Error!.Message);
        }
        finally
        {
            File.Delete(file);
        }
    }
}
