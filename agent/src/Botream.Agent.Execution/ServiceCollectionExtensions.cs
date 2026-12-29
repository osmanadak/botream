using System.Text;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Botream.Agent.Automation.Desktop;
using Botream.Agent.Automation.Web;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Expressions;

namespace Botream.Agent.Execution;

public static class ServiceCollectionExtensions
{
    /// <summary>Registers the execution engine and the built-in command executors.</summary>
    public static IServiceCollection AddBotreamExecution(this IServiceCollection services)
    {
        // Allows legacy encodings such as windows-1254 in file commands.
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

        services.AddSingleton<ICommandExecutor, CommentExecutor>();
        services.AddSingleton<ICommandExecutor, LogExecutor>();
        services.AddSingleton<ICommandExecutor, LogToFileExecutor>();
        services.AddSingleton<ICommandExecutor, DelayExecutor>();
        // Hosts in the user's desktop session register IUserPrompt (the tray app).
        services.AddSingleton<ICommandExecutor>(provider => new MessageBoxExecutor(provider.GetService<IUserPrompt>()));
        services.AddSingleton<ICommandExecutor>(provider => new SetExecutor(provider.GetService<ICredentialProvider>()));
        services.AddSingleton<ICommandExecutor>(provider => new PromptExecutor(provider.GetService<IUserPrompt>()));
        services.AddSingleton<ICommandExecutor, InputExecutor>();
        services.AddSingleton<ICommandExecutor, OutputExecutor>();
        services.AddSingleton<ICommandExecutor, VariableExecutor>();
        services.AddSingleton<ICommandExecutor, ExcelExecutor>();
        services.AddSingleton<ICommandExecutor, XmlExecutor>();
        services.AddSingleton<ICommandExecutor, JsonExecutor>();
        services.AddSingleton<ICommandExecutor, PdfExecutor>();
        services.AddSingleton<ICommandExecutor, CsvExecutor>();
        services.AddSingleton<ICommandExecutor, ZipExecutor>();
        services.AddSingleton<ICommandExecutor, ClipboardExecutor>();
        services.AddSingleton<ICommandExecutor, ProcessExecutor>();
        services.AddSingleton<ICommandExecutor, JavaScriptExecutor>();
        services.AddSingleton<ICommandExecutor, DatabaseExecutor>();
        services.AddSingleton<ICommandExecutor, FileExecutor>();
        services.AddSingleton<ICommandExecutor, FolderExecutor>();
        services.AddSingleton<ICommandExecutor, RunExecutor>();

        // Hosts register ICredentialProvider / ITaskResolver when they can reach the server.
        services.AddSingleton<ICommandExecutor>(provider => new MailExecutor(provider.GetService<ICredentialProvider>(), provider.GetService<IServerMail>()));
        services.AddSingleton<ICommandExecutor>(provider => new RestApiExecutor(provider.GetService<ICredentialProvider>()));
        // The AI model is called by the server; hosts with a connection register IAiClient.
        services.AddSingleton<ICommandExecutor>(provider => new AiExecutor(provider.GetService<IAiClient>()));
        services.AddSingleton<ICommandExecutor>(provider =>
            new RunTaskExecutor(provider.GetRequiredService<ExecutionEngine>, provider.GetService<ITaskResolver>()));
        // stoptask/pausetask/resumetask --name reach other runs through the server (ITaskControlClient).
        services.AddSingleton<ICommandExecutor>(provider => new StopTaskExecutor(provider.GetService<ITaskControlClient>()));
        services.AddSingleton<ICommandExecutor>(provider => new PauseTaskExecutor(provider.GetService<ITaskControlClient>()));
        services.AddSingleton<ICommandExecutor>(provider => new ResumeTaskExecutor(provider.GetService<ITaskControlClient>()));
        // humantask: forms in the web app's Inbox, through the server (IHumanTaskClient).
        services.AddSingleton<ICommandExecutor>(provider => new HumanTaskExecutor(provider.GetService<IHumanTaskClient>()));
        // Work queues live on the server; hosts with a connection register IWorkQueueClient.
        services.AddSingleton<ICommandExecutor>(provider => new QueueExecutor(provider.GetService<IWorkQueueClient>()));

        // Web automation (hosts may register their own IWebAutomationFactory / options first).
        services.TryAddSingleton(new WebAutomationOptions());
        services.TryAddSingleton<IWebAutomationFactory, PlaywrightWebAutomationFactory>();
        // The AI task generator explores pages in a browser of its own.
        services.TryAddSingleton<IWebExplorerFactory, WebExplorerFactory>();
        services.AddSingleton<ICommandExecutor, BrowserExecutor>();
        services.AddSingleton<ICommandExecutor, CaptureExecutor>();

        // Desktop automation (FlaUI). The window probe for conditions is one long-lived instance.
        services.TryAddSingleton<IDesktopAutomationFactory, FlaUiDesktopAutomationFactory>();
        services.TryAddSingleton<IWindowProbe>(_ => new FlaUiDesktopAutomation());
        services.AddSingleton<ICommandExecutor, WindowExecutor>();
        services.AddSingleton<ICommandExecutor, DesktopExecutor>();
        services.AddSingleton<ICommandExecutor, SendKeysExecutor>();
        services.AddSingleton<ICommandExecutor, MouseExecutor>();
        services.AddSingleton<ICommandExecutor, ScreenshotExecutor>();
        services.AddSingleton<ICommandExecutor, ImageExecutor>();
        // SAP GUI for Windows through SAP GUI Scripting (late-bound COM; nothing to install with the agent).
        services.TryAddSingleton<ISapGui, Botream.Agent.Automation.Desktop.Sap.SapGuiScripting>();
        services.AddSingleton<ICommandExecutor>(provider => new SapExecutor(provider.GetService<ISapGui>(), provider.GetService<ICredentialProvider>()));
        // Windows' built-in OCR; hosts may register another IOcrEngine first.
        services.TryAddSingleton<IOcrEngine, WindowsOcr>();
        services.AddSingleton<ICommandExecutor>(provider => new OcrExecutor(provider.GetRequiredService<IDesktopAutomationFactory>(), provider.GetService<IOcrEngine>()));
        // Document understanding: PDF pages rendered and read with Windows' OCR, fields asked from the server's AI model.
        services.TryAddSingleton<IDocumentImaging, WindowsDocumentImaging>();
        services.AddSingleton<ICommandExecutor>(provider => new DocumentExecutor(provider.GetService<IDocumentImaging>(), provider.GetService<IAiClient>()));
        // Waits on files, windows, desktop/web elements and the screen.
        // The wait command also answers the element and picture conditions of if/elseif.
        services.AddSingleton<WaitExecutor>();
        services.AddSingleton<ICommandExecutor>(provider => provider.GetRequiredService<WaitExecutor>());
        services.AddSingleton(provider => new ConditionEvaluator(provider.GetService<IWindowProbe>(), provider.GetRequiredService<WaitExecutor>()));
        // A failed run keeps a picture of the screen (hosts without a desktop may register none).
        services.TryAddSingleton<IScreenPictureTaker, GdiScreenPictureTaker>();
        services.AddSingleton<ExecutionEngine>();
        return services;
    }
}
