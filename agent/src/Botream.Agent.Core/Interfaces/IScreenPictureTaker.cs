using Botream.Agent.Core.Models;

namespace Botream.Agent.Core.Interfaces;

/// <summary>
/// Takes a picture of the whole screen when a task fails, so the execution page shows what the
/// robot saw. Hosts without a desktop (session 0, tests) register none.
/// </summary>
public interface IScreenPictureTaker
{
    /// <summary>Null when there is no screen to picture (locked session, empty area).</summary>
    ScreenPicture? TakeScreen();
}
