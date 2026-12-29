namespace Botream.Agent.Core.Interfaces;

public enum MessageButtons
{
    Ok,
    YesNo,
    OkCancel,
    YesNoCancel,
}

/// <summary>What a <c>prompt</c> dialog asks for.</summary>
public enum PromptKind
{
    Text,
    Password,
    Number,
    Choice,
    File,
    Folder,
}

/// <summary>A question for the person at the machine; <see cref="Options"/> are the choices of <see cref="PromptKind.Choice"/>.</summary>
public sealed record PromptRequest(string Title, string Message, PromptKind Kind, string? Default, IReadOnlyList<string> Options);

/// <summary>
/// Dialogs shown to the person at the agent machine (<c>messagebox</c>, <c>prompt</c>). Only hosts
/// running in the user's desktop session provide it; the Windows service does not.
/// </summary>
public interface IUserPrompt
{
    /// <summary>
    /// Shows the message and waits for a choice: <c>ok</c>, <c>yes</c>, <c>no</c> or <c>cancel</c>.
    /// With <paramref name="autoClose"/> the dialog counts down and closes by itself, answering
    /// <c>timeout</c>. Cancelling the token closes it and throws <see cref="OperationCanceledException"/>.
    /// </summary>
    Task<string> ShowMessageAsync(string title, string message, MessageButtons buttons, TimeSpan? autoClose, CancellationToken cancellationToken);

    /// <summary>
    /// Asks for a value and waits for it; null when the person cancels. Cancelling the token closes
    /// the dialog and throws <see cref="OperationCanceledException"/>.
    /// </summary>
    Task<string?> AskAsync(PromptRequest request, CancellationToken cancellationToken);
}
