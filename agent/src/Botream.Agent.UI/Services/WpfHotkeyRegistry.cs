using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Botream.Agent.Hosting.Triggers;

namespace Botream.Agent.UI.Services;

/// <summary>
/// Hotkey triggers: system-wide key combinations registered with Windows on the UI thread (a hidden
/// message-only window receives WM_HOTKEY). A combination another program holds is refused.
/// </summary>
public sealed class WpfHotkeyRegistry : IHotkeyRegistry
{
    private const int WmHotkey = 0x0312;
    private const uint NoRepeat = 0x4000;
    private static readonly IntPtr MessageOnly = new(-3);

    private readonly Dictionary<int, Action> _handlers = [];
    private HwndSource? _window;
    private int _nextId = 0x5200;

    public IDisposable? Register(Hotkey hotkey, Action pressed, out string? error)
    {
        string? failure = null;
        IDisposable? registration = null;
        Application.Current.Dispatcher.Invoke(() =>
        {
            _window ??= CreateWindow();
            var id = _nextId++;
            if (!RegisterHotKey(_window.Handle, id, hotkey.Modifiers | NoRepeat, hotkey.VirtualKey))
            {
                failure = Marshal.GetLastWin32Error() == 1409 ? "another program already uses it" : $"Windows error {Marshal.GetLastWin32Error()}";
                return;
            }
            _handlers[id] = pressed;
            registration = new Registration(this, id);
        });
        error = failure;
        return registration;
    }

    private HwndSource CreateWindow()
    {
        var window = new HwndSource(new HwndSourceParameters("Botream hotkeys") { ParentWindow = MessageOnly, Width = 0, Height = 0, WindowStyle = 0 });
        window.AddHook(Hook);
        return window;
    }

    private IntPtr Hook(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message == WmHotkey && _handlers.TryGetValue(wParam.ToInt32(), out var pressed))
        {
            handled = true;
            // The task starts through the server; the UI thread must not wait for it.
            Task.Run(pressed);
        }
        return IntPtr.Zero;
    }

    private void Release(int id) =>
        Application.Current?.Dispatcher.Invoke(() =>
        {
            if (_window is not null) UnregisterHotKey(_window.Handle, id);
            _handlers.Remove(id);
        });

    private sealed class Registration(WpfHotkeyRegistry owner, int id) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0) owner.Release(id);
        }
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint virtualKey);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
}
