using System.Windows;
using Botream.LicenseGenerator.Cli;

namespace Botream.LicenseGenerator;

/// <summary>Opens the window, or runs a command-line action when arguments ask for one.</summary>
public partial class App : Application
{
    /// <inheritdoc />
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        if (CommandLine.IsCommand(e.Args))
        {
            CommandLine.AttachToParentConsole();
            var exitCode = CommandLine.Run(e.Args, Console.Out, Console.Error);
            Console.Out.Flush();
            Shutdown(exitCode);
            return;
        }
        var window = new MainWindow();
        MainWindow = window;
        window.Show();
    }
}
