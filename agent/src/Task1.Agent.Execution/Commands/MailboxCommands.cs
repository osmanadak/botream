using System.Text.RegularExpressions;
using MailKit;
using MailKit.Net.Imap;
using MailKit.Search;
using MailKit.Security;
using MimeKit;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Engine;
using Task1.Agent.Execution.Variables;

namespace Task1.Agent.Execution.Commands;

/// <summary>
/// The IMAP side of <c>mail</c>: <c>read</c> lists messages as records (their <c>Id</c> is what
/// <c>saveattachments</c>, <c>move</c>, <c>delete</c> and <c>markread</c> take; it is valid within
/// its folder). Every command connects, works and disconnects.
/// </summary>
internal static class Mailbox
{
    public static async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, ICredentialProvider? credentials, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        using var client = new ImapClient { Timeout = 60_000 };
        var server = command.Text(context, "server");
        var port = (int)command.Number(context, "port", 993);
        var security = !command.Bool(context, "ssl", true) ? SecureSocketOptions.None
            : port == 993 ? SecureSocketOptions.SslOnConnect
            : SecureSocketOptions.StartTls;
        var secret = await Credentials.ResolveAsync(
            command.Value(context, "credential") ?? throw new DslRuntimeException("Missing required parameter --credential"), credentials, cancellationToken);
        var oauth = MailOAuth.IsOAuth(command, context);
        try
        {
            await client.ConnectAsync(server, port, security, cancellationToken);
            if (oauth) await MailOAuth.AuthenticateAsync(client, command, context, secret, command.Param("mailbox") is null ? string.Empty : command.Text(context, "mailbox").Trim(), cancellationToken);
            else await client.AuthenticateAsync(secret.Username, secret.Password, cancellationToken);
        }
        catch (AuthenticationException)
        {
            throw new DslRuntimeException($"The mail server {server} did not accept the user name or password of '{secret.Username}'");
        }

        var folder = await FolderAsync(client, command.Text(context, "folder", "INBOX"), cancellationToken);
        // Reading leaves the mailbox as it is unless it is asked to mark the messages read.
        var changes = action != "saveattachments" && (action != "read" || command.Bool(context, "markread", false));
        await folder.OpenAsync(changes ? FolderAccess.ReadWrite : FolderAccess.ReadOnly, cancellationToken);

        switch (action)
        {
            case "read":
                Web.SetOutput(command, context, await ReadAsync(folder, command, context, cancellationToken), required: true);
                break;
            case "saveattachments":
            {
                var message = await MessageAsync(folder, Id(command, context), cancellationToken);
                var saved = await SaveAttachmentsAsync(message, FileSystem.FullPath(command, context, "destination"), command.Text(context, "filter", "*"), cancellationToken);
                context.Log(ExecutionLogLevel.Info, $"{saved.Count} attachment(s) saved");
                Web.SetOutput(command, context, saved.Select(path => (object?)path).ToList());
                break;
            }
            case "move":
            {
                var target = await FolderAsync(client, command.Text(context, "target"), cancellationToken);
                await RequireAsync(folder, Id(command, context), cancellationToken);
                await folder.MoveToAsync(Id(command, context), target, cancellationToken);
                break;
            }
            case "delete":
                await RequireAsync(folder, Id(command, context), cancellationToken);
                await folder.AddFlagsAsync(Id(command, context), MessageFlags.Deleted, silent: true, cancellationToken);
                await folder.ExpungeAsync([Id(command, context)], cancellationToken);
                break;
            case "markread":
                await RequireAsync(folder, Id(command, context), cancellationToken);
                if (command.Bool(context, "read", true)) await folder.AddFlagsAsync(Id(command, context), MessageFlags.Seen, silent: true, cancellationToken);
                else await folder.RemoveFlagsAsync(Id(command, context), MessageFlags.Seen, silent: true, cancellationToken);
                break;
        }
        await client.DisconnectAsync(quit: true, cancellationToken);
    }

    private static async Task<List<object?>> ReadAsync(IMailFolder folder, CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var query = command.Bool(context, "unread", true) ? SearchQuery.NotSeen : SearchQuery.All;
        if (command.Param("from") is not null) query = query.And(SearchQuery.FromContains(command.Text(context, "from")));
        if (command.Param("subject") is not null) query = query.And(SearchQuery.SubjectContains(command.Text(context, "subject")));
        if (command.Param("since") is not null) query = query.And(SearchQuery.DeliveredAfter(ValueConverter.ToDateTime(command.Value(context, "since")).Date));

        var max = (int)command.Number(context, "max", 50);
        if (max < 1) throw new DslRuntimeException("--max must be at least 1");
        // Ids grow with arrival, so the highest ones are the newest messages.
        var ids = (await folder.SearchAsync(query, cancellationToken)).OrderByDescending(id => id.Id).Take(max).ToList();
        var flags = ids.Count == 0
            ? []
            : (await folder.FetchAsync(ids, MessageSummaryItems.UniqueId | MessageSummaryItems.Flags, cancellationToken))
                .ToDictionary(summary => summary.UniqueId, summary => summary.Flags ?? MessageFlags.None);

        var messages = new List<object?>(ids.Count);
        foreach (var id in ids)
        {
            var message = await folder.GetMessageAsync(id, cancellationToken);
            messages.Add(ToRecord(message, id.Id, flags.TryGetValue(id, out var state) && state.HasFlag(MessageFlags.Seen)));
        }
        if (command.Bool(context, "markread", false) && ids.Count > 0)
        {
            await folder.AddFlagsAsync(ids, MessageFlags.Seen, silent: true, cancellationToken);
        }
        context.Log(ExecutionLogLevel.Info, $"{messages.Count} message(s) read from {folder.FullName}");
        return messages;
    }

    /// <summary>A message as the record tasks work with.</summary>
    internal static Dictionary<string, object?> ToRecord(MimeMessage message, uint id, bool isRead)
    {
        var sender = message.From.Mailboxes.FirstOrDefault();
        var record = ValueConverter.NewRecord();
        record["Id"] = (decimal)id;
        record["From"] = sender?.Address ?? string.Empty;
        record["FromName"] = sender?.Name ?? string.Empty;
        record["To"] = string.Join(", ", message.To.Mailboxes.Select(mailbox => mailbox.Address));
        record["Cc"] = string.Join(", ", message.Cc.Mailboxes.Select(mailbox => mailbox.Address));
        record["Subject"] = message.Subject ?? string.Empty;
        record["Date"] = message.Date == default ? null : message.Date.LocalDateTime;
        record["Body"] = message.TextBody ?? string.Empty;
        record["HtmlBody"] = message.HtmlBody ?? string.Empty;
        record["IsRead"] = isRead;
        record["Attachments"] = Attachments(message).Select(attachment => (object?)attachment.Name).ToList();
        return record;
    }

    /// <summary>Saves the attachments whose name matches the wildcard filter; returns the files written.</summary>
    internal static async Task<List<string>> SaveAttachmentsAsync(MimeMessage message, string folder, string filter, CancellationToken cancellationToken)
    {
        var pattern = new Regex("^" + Regex.Escape(filter.Trim()).Replace("\\*", ".*").Replace("\\?", ".") + "$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        Directory.CreateDirectory(folder);
        var saved = new List<string>();
        foreach (var (name, entity) in Attachments(message))
        {
            if (!pattern.IsMatch(name)) continue;
            var path = Unused(Path.Combine(folder, name));
            await using (var stream = File.Create(path))
            {
                if (entity is MessagePart { Message: { } attached }) await attached.WriteToAsync(stream, cancellationToken);
                else if (entity is MimePart { Content: { } content }) await content.DecodeToAsync(stream, cancellationToken);
            }
            saved.Add(path);
        }
        return saved;
    }

    /// <summary>Attachments with a file name that is safe on disk (the sender chooses the name).</summary>
    private static IEnumerable<(string Name, MimeEntity Entity)> Attachments(MimeMessage message)
    {
        var index = 0;
        foreach (var entity in message.Attachments)
        {
            index++;
            var name = entity is MimePart part ? part.FileName : entity.ContentDisposition?.FileName;
            name = Path.GetFileName((name ?? string.Empty).Replace('/', '\\')).Trim();
            foreach (var invalid in Path.GetInvalidFileNameChars()) name = name.Replace(invalid, '_');
            if (name.Length == 0) name = entity is MessagePart ? $"attachment{index}.eml" : $"attachment{index}";
            yield return (name, entity);
        }
    }

    /// <summary>The path, or "name (2).ext"… when a file is already there: nothing is overwritten.</summary>
    private static string Unused(string path)
    {
        if (!File.Exists(path)) return path;
        var folder = Path.GetDirectoryName(path)!;
        var name = Path.GetFileNameWithoutExtension(path);
        var extension = Path.GetExtension(path);
        for (var copy = 2; ; copy++)
        {
            var candidate = Path.Combine(folder, $"{name} ({copy}){extension}");
            if (!File.Exists(candidate)) return candidate;
        }
    }

    private static UniqueId Id(CommandNode command, TaskExecutionContext context)
    {
        var id = command.Number(context, "id");
        return id >= 1 && id <= uint.MaxValue && id == decimal.Truncate(id)
            ? new UniqueId((uint)id)
            : throw new DslRuntimeException($"--id must be the Id of a message from mail --action:read, got {id}");
    }

    private static async Task<MimeMessage> MessageAsync(IMailFolder folder, UniqueId id, CancellationToken cancellationToken)
    {
        await RequireAsync(folder, id, cancellationToken);
        return await folder.GetMessageAsync(id, cancellationToken);
    }

    private static async Task RequireAsync(IMailFolder folder, UniqueId id, CancellationToken cancellationToken)
    {
        if ((await folder.SearchAsync(SearchQuery.Uids([id]), cancellationToken)).Count == 0)
        {
            throw new DslRuntimeException($"No message with id {id.Id} in {folder.FullName} (ids belong to the folder they were read from)");
        }
    }

    private static async Task<IMailFolder> FolderAsync(ImapClient client, string name, CancellationToken cancellationToken)
    {
        if (name.Trim().Equals("INBOX", StringComparison.OrdinalIgnoreCase)) return client.Inbox;
        try
        {
            return await client.GetFolderAsync(name.Trim(), cancellationToken);
        }
        catch (FolderNotFoundException)
        {
            throw new DslRuntimeException($"Mail folder not found: {name}");
        }
    }
}
