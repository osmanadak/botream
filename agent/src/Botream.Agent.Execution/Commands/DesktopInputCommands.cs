using System.Runtime.InteropServices;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// <c>mouse --action:click|doubleclick|rightclick|middleclick|move|drag|scroll|getposition</c> at
/// pixel positions, for programs whose elements cannot be captured (remote desktops, drawings).
/// With <c>--window</c> the positions are counted from that window's top-left corner.
/// </summary>
public sealed class MouseExecutor(IDesktopAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "mouse";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var desktop = DesktopParams.Session(context, factory);
        var window = command.Param("window") is null ? null : DesktopParams.Window(command, context);
        var timeout = DesktopParams.Timeout(command, context, 5);
        var action = command.Required("action").ToLowerInvariant();

        if (action == "getposition")
        {
            var (x, y) = await desktop.GetMousePositionAsync(window, timeout, cancellationToken);
            var position = ValueConverter.NewRecord();
            position["X"] = (decimal)x;
            position["Y"] = (decimal)y;
            Web.SetOutput(command, context, position, required: true);
            return;
        }

        var request = action switch
        {
            "click" => At(MouseAction.Click, command, context, required: false),
            "doubleclick" => At(MouseAction.DoubleClick, command, context, required: false),
            "rightclick" => At(MouseAction.RightClick, command, context, required: false),
            "middleclick" => At(MouseAction.MiddleClick, command, context, required: false),
            "move" => At(MouseAction.Move, command, context, required: true),
            "drag" => At(MouseAction.Drag, command, context, required: true) with
            {
                ToX = (int)command.Number(context, "tox"),
                ToY = (int)command.Number(context, "toy"),
            },
            "scroll" => At(MouseAction.Scroll, command, context, required: false) with { Amount = (double)command.Number(context, "amount") },
            _ => throw new DslRuntimeException($"Unknown mouse action '{command.Param("action")}'"),
        };
        await desktop.MouseAsync(window, request, timeout, cancellationToken);
    }

    /// <summary><c>--x</c> and <c>--y</c> go together; without them the action happens where the pointer is.</summary>
    private static MouseRequest At(MouseAction action, CommandNode command, TaskExecutionContext context, bool required)
    {
        var hasX = command.Param("x") is not null;
        var hasY = command.Param("y") is not null;
        if (hasX != hasY) throw new DslRuntimeException("--x and --y must be given together");
        if (!hasX)
        {
            return required ? throw new DslRuntimeException("Missing required parameter --x") : new MouseRequest(action);
        }
        return new MouseRequest(action, (int)command.Number(context, "x"), (int)command.Number(context, "y"));
    }
}

/// <summary>
/// <c>screenshot --file [--window] [--x --y --width --height]</c>: a picture of the screen, of a
/// window or of an area of either, e.g. as evidence when something goes wrong.
/// </summary>
public sealed class ScreenshotExecutor(IDesktopAutomationFactory factory) : ICommandExecutor
{
    public string CommandType => "screenshot";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var file = FileSystem.FullPath(command, context, "file");
        var window = command.Param("window") is null ? null : DesktopParams.Window(command, context);
        try
        {
            await DesktopParams.Session(context, factory).SaveScreenshotAsync(
                window, DesktopParams.Area(command, context), file, DesktopParams.Timeout(command, context, 5), cancellationToken);
        }
        catch (ArgumentException exception)
        {
            throw new DslRuntimeException(exception.Message);
        }
        Web.SetOutput(command, context, file);
    }
}

/// <summary><c>clipboard --action:settext|gettext|clear</c>: the Windows clipboard of the signed-in user, as text.</summary>
public sealed class ClipboardExecutor : ICommandExecutor
{
    public string CommandType => "clipboard";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "settext":
                NativeClipboard.SetText(ValueConverter.ToText(command.Value(context, "text") ?? throw new DslRuntimeException("Missing required parameter --text")));
                break;
            case "gettext":
                Web.SetOutput(command, context, NativeClipboard.GetText(), required: true);
                break;
            case "clear":
                NativeClipboard.Clear();
                break;
            default:
                throw new DslRuntimeException($"Unknown clipboard action '{command.Param("action")}'");
        }
        return Task.CompletedTask;
    }
}

/// <summary>
/// The clipboard through Win32, so no UI framework (and no STA thread) is needed. Another program
/// may hold the clipboard for a moment, so opening it is retried.
/// </summary>
internal static class NativeClipboard
{
    private const uint UnicodeText = 13;
    private const uint Moveable = 0x0002;

    public static string GetText() => WithClipboard(() =>
    {
        if (!IsClipboardFormatAvailable(UnicodeText)) return string.Empty;
        var handle = GetClipboardData(UnicodeText);
        if (handle == IntPtr.Zero) return string.Empty;
        var pointer = GlobalLock(handle);
        if (pointer == IntPtr.Zero) return string.Empty;
        try
        {
            return Marshal.PtrToStringUni(pointer) ?? string.Empty;
        }
        finally
        {
            GlobalUnlock(handle);
        }
    });

    public static void SetText(string text) => WithClipboard(() =>
    {
        EmptyClipboard();
        if (text.Length == 0) return true;
        var bytes = (text.Length + 1) * 2;
        var handle = GlobalAlloc(Moveable, (UIntPtr)bytes);
        if (handle == IntPtr.Zero) throw new DslRuntimeException("Not enough memory to put the text on the clipboard");
        var pointer = GlobalLock(handle);
        Marshal.Copy(text.ToCharArray(), 0, pointer, text.Length);
        Marshal.WriteInt16(pointer, text.Length * 2, 0);
        GlobalUnlock(handle);
        // On success the clipboard owns the memory.
        if (SetClipboardData(UnicodeText, handle) == IntPtr.Zero)
        {
            GlobalFree(handle);
            throw new DslRuntimeException("Could not put the text on the clipboard");
        }
        return true;
    });

    public static void Clear() => WithClipboard(EmptyClipboard);

    private static T WithClipboard<T>(Func<T> action)
    {
        for (var attempt = 0; !OpenClipboard(IntPtr.Zero); attempt++)
        {
            if (attempt >= 20) throw new DslRuntimeException("The clipboard is in use by another program");
            Thread.Sleep(50);
        }
        try
        {
            return action();
        }
        finally
        {
            CloseClipboard();
        }
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool OpenClipboard(IntPtr owner);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseClipboard();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EmptyClipboard();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsClipboardFormatAvailable(uint format);

    [DllImport("user32.dll")]
    private static extern IntPtr GetClipboardData(uint format);

    [DllImport("user32.dll")]
    private static extern IntPtr SetClipboardData(uint format, IntPtr data);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalLock(IntPtr handle);

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalUnlock(IntPtr handle);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalFree(IntPtr handle);
}
