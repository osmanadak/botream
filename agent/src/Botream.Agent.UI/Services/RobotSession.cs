using System.Runtime.InteropServices;

namespace Botream.Agent.UI.Services;

/// <summary>
/// On an unattended robot machine the desktop must stay usable: no sleep, no display timeout and no
/// screen saver (which would lock the session). Applied from the UI thread, which lives as long as
/// the app, because the power request belongs to the calling thread.
/// </summary>
public static class RobotSession
{
    private const uint EsContinuous = 0x80000000;
    private const uint EsSystemRequired = 0x00000001;
    private const uint EsDisplayRequired = 0x00000002;
    private const uint SpiSetScreenSaveActive = 0x0011;
    private const uint SpifUpdateIniFile = 0x01;
    private const uint SpifSendChange = 0x02;

    public static void Apply(bool unattended)
    {
        SetThreadExecutionState(unattended ? EsContinuous | EsSystemRequired | EsDisplayRequired : EsContinuous);
        // Only switched off for robots; a workstation user's own screen saver is left alone.
        if (unattended) SystemParametersInfo(SpiSetScreenSaveActive, 0, IntPtr.Zero, SpifUpdateIniFile | SpifSendChange);
    }

    [DllImport("kernel32.dll")]
    private static extern uint SetThreadExecutionState(uint flags);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint winIni);
}
