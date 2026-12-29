using Botream.Agent.Core.Models;

namespace Botream.Agent.Core.Interfaces;

/// <summary>A username/password pair. Never log <see cref="Password"/>.</summary>
public sealed record CredentialSecret(string Username, string Password)
{
    public override string ToString() => $"CredentialSecret {{ Username = {Username}, Password = *** }}";
}

/// <summary>
/// Resolves <c>set --type:credential --vault --credential</c> references just in time (the host
/// asks the server). Not registered means credential variables cannot be used on this agent.
/// </summary>
public interface ICredentialProvider
{
    Task<CredentialSecret> GetAsync(string vault, string credential, CancellationToken cancellationToken);
}

/// <summary>A task called by <c>runtask</c>: its JSON command tree, and its self-healing policy (null: the caller's).</summary>
public sealed record ResolvedTask(string Name, IReadOnlyList<CommandNode> Commands, HealingMode? HealingMode = null);

/// <summary>
/// Finds tasks for <c>runtask --name</c>. The host supplies the called tasks together with the
/// main task (or fetches them from the server).
/// </summary>
public interface ITaskResolver
{
    Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken);
}

/// <summary>
/// A work item taken from a queue; <see cref="Data"/> is a DSL value (usually a record),
/// <see cref="Due"/> its deadline in local time (null: none, or a server that predates deadlines).
/// </summary>
public sealed record WorkItem(string Id, string? Reference, object? Data, int Attempt, int Priority, string Status, DateTime? Due = null);

/// <summary>
/// Work queues on the server, for the <c>queue</c> command and <c>loop --type:queue</c>: items
/// are added, taken one at a time by the running execution, and completed or failed. Not
/// registered means this agent runs without a server (queues cannot be used).
/// </summary>
public interface IWorkQueueClient
{
    /// <summary>
    /// Adds an item; Added is false when one with the same reference is already open or completed.
    /// <paramref name="due"/> is its deadline; null takes the queue's SLA (servers that predate deadlines ignore it).
    /// </summary>
    Task<(string Id, bool Added)> AddAsync(string queue, object? data, string? reference, int priority, DateTimeOffset? due, CancellationToken cancellationToken);

    /// <summary>The next new item (highest priority, earliest deadline, oldest first), now in progress for this run; null when the queue is empty.</summary>
    Task<WorkItem?> NextAsync(string queue, CancellationToken cancellationToken);

    Task CompleteAsync(string itemId, object? result, CancellationToken cancellationToken);

    /// <summary>
    /// Fails the item; true when it went back to the queue for another try. With
    /// <paramref name="allowRetry"/> false (a business error: bad data) it fails for good.
    /// </summary>
    Task<bool> FailAsync(string itemId, string reason, bool allowRetry, CancellationToken cancellationToken);

    /// <summary>Items in the queue, of one status (New, InProgress, Completed, Failed) or all.</summary>
    Task<int> CountAsync(string queue, string? status, CancellationToken cancellationToken);
}

/// <summary>What <c>stoptask</c>, <c>pausetask</c> and <c>resumetask --name</c> do to another task's runs.</summary>
public enum TaskControlAction
{
    Stop,
    Pause,
    Resume,
}

/// <summary>
/// Stops, pauses or resumes the runs of another task on any agent (<c>stoptask</c>, <c>pausetask</c>,
/// <c>resumetask --name</c>). The host asks the server, which knows every run; refusals (no such
/// task) come back as <see cref="InvalidOperationException"/>. Not registered: no server.
/// </summary>
public interface ITaskControlClient
{
    /// <summary>How many runs were stopped, paused or resumed.</summary>
    Task<int> ControlAsync(TaskControlAction action, string task, string? message, CancellationToken cancellationToken);
}

/// <summary>A file shown next to a human task's form.</summary>
public sealed record HumanTaskFile(string Name, string ContentType, byte[] Data);

/// <summary>
/// What <c>humantask --action:ask/create</c> asks for: the form (the --fields text with --required
/// and --readonly, parsed by the server), its starting values, buttons and who may complete it.
/// </summary>
public sealed record HumanTaskRequest(
    string Title,
    string? Description,
    string Fields,
    string? Required,
    string? ReadOnly,
    object? Values,
    IReadOnlyList<string> Outcomes,
    IReadOnlyList<string> Assignees,
    double TimeoutMinutes,
    HumanTaskFile? File,
    bool CancelWithRun);

/// <summary>A field of a human task's form: its name and type (text, multiline, number, date, boolean, choice).</summary>
public sealed record HumanTaskFieldInfo(string Name, string Type);

/// <summary>
/// A human task as the server has it: Status is Open, Completed, Cancelled or Expired; once
/// completed, <see cref="Values"/> holds what the person entered (dates as yyyy-MM-dd text).
/// </summary>
public sealed record HumanTaskState(
    int Id,
    string Title,
    string Status,
    string? Outcome,
    string? CompletedBy,
    DateTimeOffset? CompletedAt,
    IReadOnlyList<HumanTaskFieldInfo> Fields,
    IReadOnlyDictionary<string, object?>? Values);

/// <summary>
/// Human tasks in the Inbox of the web app (<c>humantask</c>). The host asks the server; refusals
/// (bad form, no such task) come back as <see cref="InvalidOperationException"/>. Not registered: no server.
/// </summary>
public interface IHumanTaskClient
{
    Task<HumanTaskState> CreateAsync(HumanTaskRequest request, CancellationToken cancellationToken);

    Task<HumanTaskState> GetAsync(int id, CancellationToken cancellationToken);

    Task<HumanTaskState> CancelAsync(int id, CancellationToken cancellationToken);
}

/// <summary>Resolver over a fixed set of tasks (a run bundle, tests).</summary>
public sealed class InMemoryTaskResolver(IEnumerable<ResolvedTask> tasks) : ITaskResolver
{
    private readonly Dictionary<string, ResolvedTask> _tasks = tasks.ToDictionary(task => task.Name, StringComparer.OrdinalIgnoreCase);

    public Task<ResolvedTask?> ResolveAsync(string name, CancellationToken cancellationToken) =>
        Task.FromResult(_tasks.GetValueOrDefault(name));
}

/// <summary>A field of <c>ai --action:extract</c>: its name and type (text, number, date, boolean, list, or table with <paramref name="Columns"/>).</summary>
public sealed record AiField(string Name, string Type, IReadOnlyList<AiField>? Columns = null);

/// <summary>A picture the model reads (PNG, JPEG, GIF or WebP).</summary>
public sealed record AiPicture(string ContentType, byte[] Data);

/// <summary>
/// One call of the <c>ai</c> command: the action (ask, extract, classify), what it needs (prompt,
/// fields, categories), optional instructions, and the input as text and/or a picture; <see cref="Source"/>
/// names the file it came from.
/// </summary>
public sealed record AiRequest(
    string Action,
    string? Prompt,
    string? Instructions,
    IReadOnlyList<AiField> Fields,
    IReadOnlyList<string> Categories,
    string? Text,
    string? Source,
    AiPicture? Picture)
{
    /// <summary>More pictures after <see cref="Picture"/> (pages of a document); servers before document understanding take one.</summary>
    public IReadOnlyList<AiPicture> MorePictures { get; init; } = [];
}

/// <summary>The model that answered and the answer as a DSL value (text, or a record).</summary>
public sealed record AiAnswer(string Model, object? Value);

/// <summary>
/// Calls the AI model for the <c>ai</c> command. The host asks the server, which keeps the key and
/// the model settings (Settings → AI); refusals come back as <see cref="InvalidOperationException"/>.
/// </summary>
public interface IAiClient
{
    Task<AiAnswer> AskAsync(AiRequest request, TimeSpan timeout, CancellationToken cancellationToken);
}

/// <summary>A message for <see cref="IServerMail"/>; addresses as typed ("Name &lt;a@b.c&gt;" or a@b.c).</summary>
public sealed record ServerMailMessage(
    string? From,
    IReadOnlyList<string> To,
    IReadOnlyList<string> Cc,
    IReadOnlyList<string> Bcc,
    IReadOnlyList<string> ReplyTo,
    string Subject,
    string Body,
    bool Html,
    string Priority,
    IReadOnlyList<ServerMailAttachment> Attachments);

/// <summary>A file attached to a <see cref="ServerMailMessage"/>.</summary>
public sealed record ServerMailAttachment(string Name, byte[] Data);

/// <summary>
/// Sends <c>mail --action:send</c> without <c>--smtp</c> through the server, with its mail settings
/// (Settings → Mail (SMTP)); the SMTP password never reaches the agent. Refusals come back as
/// <see cref="InvalidOperationException"/>. Returns the SMTP server's name for the log.
/// </summary>
public interface IServerMail
{
    Task<string> SendAsync(ServerMailMessage message, TimeSpan timeout, CancellationToken cancellationToken);
}