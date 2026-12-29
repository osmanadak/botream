using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using FlaUI.Core.AutomationElements;
using FlaUI.UIA2;

namespace Botream.Agent.Automation.Desktop;

/// <summary>
/// Keeps UIA2 and UIA3 apart in one process. The managed UIA2 client (System.Windows.Automation)
/// registers its client-side proxies for Win32/WinForms windows with UIAutomationCore when it is
/// first used, and that registration is process-wide: from then on UIA3 lookups get those proxies
/// too and lose what the native ones offer (e.g. the Value pattern of Notepad's document). So the
/// managed proxies are registered only while UIA2 work runs and the native ones are restored after.
/// One UIA2 scope runs at a time.
/// </summary>
internal static class Uia2Proxies
{
    private static readonly object Gate = new();
    private static int _depth;
    private static Delegate? _managedCallback;
    private static bool _lookedUp;

    /// <summary>Runs <paramref name="work"/> with the UIA2 client-side proxies registered.</summary>
    public static T Use<T>(Func<T> work)
    {
        lock (Gate)
        {
            if (_depth++ == 0) Register(ManagedCallback());
            try
            {
                return work();
            }
            finally
            {
                // Native proxies again, so UIA3 sees windows as it always does.
                if (--_depth == 0) Register(null);
            }
        }
    }

    /// <summary>Runs <paramref name="work"/> in a UIA2 scope when the element belongs to the UIA2 tree.</summary>
    public static T For<T>(AutomationElement element, Func<T> work) => element.Automation is UIA2Automation ? Use(work) : work();

    /// <inheritdoc cref="For{T}(AutomationElement, Func{T})"/>
    public static void For(AutomationElement element, Action work) => For(element, () =>
    {
        work();
        return true;
    });

    /// <summary>
    /// The managed client's provider callback (registered by its UiaCoreApi when that is first
    /// used); null when this .NET version keeps it elsewhere, so UIA2 then works with the native proxies.
    /// </summary>
    private static Delegate? ManagedCallback()
    {
        if (_lookedUp) return _managedCallback;
        _lookedUp = true;
        try
        {
            var coreApi = typeof(System.Windows.Automation.AutomationElement).Assembly.GetType("MS.Internal.Automation.UiaCoreApi");
            if (coreApi is null) return null;
            RuntimeHelpers.RunClassConstructor(coreApi.TypeHandle);
            if (coreApi.GetField("_gchandle", BindingFlags.Static | BindingFlags.NonPublic)?.GetValue(null) is GCHandle { IsAllocated: true } handle)
            {
                _managedCallback = handle.Target as Delegate;
            }
        }
        catch (Exception exception) when (exception is TypeInitializationException or MemberAccessException or InvalidOperationException or NotSupportedException)
        {
            _managedCallback = null;
        }
        return _managedCallback;
    }

    private static void Register(Delegate? callback)
    {
        try
        {
            UiaRegisterProviderCallback(callback is null ? IntPtr.Zero : Marshal.GetFunctionPointerForDelegate(callback));
        }
        catch (Exception exception) when (exception is DllNotFoundException or EntryPointNotFoundException or ArgumentException)
        {
            // No UI Automation core to register with: lookups report their own errors.
        }
    }

    [DllImport("UIAutomationCore.dll")]
    private static extern void UiaRegisterProviderCallback(IntPtr callback);
}
