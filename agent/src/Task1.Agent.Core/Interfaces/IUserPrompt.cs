namespace Task1.Agent.Core.Interfaces;

public enum MessageButtons
{
    Ok,
    YesNo,
    OkCancel,
    YesNoCancel,
}

/// <summary>
/// Dialogs shown to the person at the agent machine (<c>messagebox</c>). Only hosts running in the
/// user's desktop session provide it; the Windows service does not.
/// </summary>
public interface IUserPrompt
{
    /// <summary>
    /// Shows the message and waits for a choice: <c>ok</c>, <c>yes</c>, <c>no</c> or <c>cancel</c>.
    /// With <paramref name="autoClose"/> the dialog counts down and closes by itself, answering
    /// <c>timeout</c>. Cancelling the token closes it and throws <see cref="OperationCanceledException"/>.
    /// </summary>
    Task<string> ShowMessageAsync(string title, string message, MessageButtons buttons, TimeSpan? autoClose, CancellationToken cancellationToken);
}
