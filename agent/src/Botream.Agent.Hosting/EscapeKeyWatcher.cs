using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Botream.Agent.Hosting;

/// <summary>
/// Notices Esc anywhere on the desktop (a low-level keyboard hook on its own message-loop thread)
/// and swallows it. Used while a web capture runs: the picker in the page only sees keys when the
/// page has the keyboard focus, which it often does not (the editor, the address bar, another window).
/// </summary>
public sealed class EscapeKeyWatcher : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int WmKeyDown = 0x0100;
    private const int WmSysKeyDown = 0x0104;
    private const int WmQuit = 0x0012;
    private const int VkEscape = 0x1B;

    private readonly Action _pressed;
    private readonly HookProc _proc;
    private readonly Thread _thread;
    private readonly ManualResetEventSlim _ready = new();
    private uint _threadId;

    /// <param name="pressed">Called on a thread-pool thread at every Esc that is not let through.</param>
    public EscapeKeyWatcher(Action pressed)
    {
        _pressed = pressed;
        _proc = OnKeyboard; // kept alive while the hook exists
        _thread = new Thread(Run) { IsBackground = true, Name = "Esc watcher" };
        _thread.Start();
        _ready.Wait(TimeSpan.FromSeconds(2));
    }

    /// <summary>Esc reaches the window in front untouched (e.g. the "Cancel the capture?" dialog it closes).</summary>
    public bool PassThrough
    {
        get => Volatile.Read(ref _passThrough);
        set => Volatile.Write(ref _passThrough, value);
    }

    private bool _passThrough;

    public void Dispose()
    {
        if (_threadId != 0) PostThreadMessage(_threadId, WmQuit, IntPtr.Zero, IntPtr.Zero);
        _thread.Join(TimeSpan.FromSeconds(2));
        _ready.Dispose();
    }

    private void Run()
    {
        _threadId = GetCurrentThreadId();
        var module = GetModuleHandle(Process.GetCurrentProcess().MainModule?.ModuleName);
        var hook = SetWindowsHookEx(WhKeyboardLl, _proc, module, 0);
        _ready.Set();
        if (hook == IntPtr.Zero) return; // no desktop (Windows service): the page picker still handles Esc
        try
        {
            // Low-level hooks are called through this thread's message loop.
            while (GetMessage(out var message, IntPtr.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref message);
                DispatchMessage(ref message);
            }
        }
        finally
        {
            UnhookWindowsHookEx(hook);
        }
    }

    private IntPtr OnKeyboard(int code, IntPtr message, IntPtr data)
    {
        if (code >= 0 && !PassThrough && message.ToInt32() is WmKeyDown or WmSysKeyDown && Marshal.ReadInt32(data) == VkEscape)
        {
            ThreadPool.QueueUserWorkItem(_ => _pressed());
            return 1;
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    private delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct Msg
    {
        public IntPtr Hwnd;
        public uint Message;
        public IntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public int X;
        public int Y;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out Msg message, IntPtr hwnd, uint filterMin, uint filterMax);

    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref Msg message);

    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage(ref Msg message);

    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint threadId, int message, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);
}
