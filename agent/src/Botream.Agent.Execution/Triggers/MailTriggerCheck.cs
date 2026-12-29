using MailKit;
using MailKit.Net.Imap;
using MailKit.Search;
using MailKit.Security;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Triggers;

/// <summary>The mailbox a mail trigger watches (see the mail trigger config in @botream/shared).</summary>
public sealed record MailTriggerSettings(
    string Server,
    int Port,
    string Security,
    string AuthType,
    string? Tenant,
    string? Mailbox,
    string Folder,
    string? FromContains,
    string? SubjectContains);

/// <summary>
/// One look into a mail trigger's mailbox: the unread messages that match, oldest first, each handed
/// over as the record <c>mail --action:read</c> gives (Id, From, Subject, Body, Attachments…). A
/// message is marked read once it was handed over, so it starts the task only once.
/// </summary>
public static class MailTriggerCheck
{
    /// <summary>At most this many messages per look; the rest come at the next one.</summary>
    public const int MaxPerCheck = 20;

    /// <summary>
    /// Returns how many messages were handed over. <paramref name="handle"/> answers whether the
    /// message is done with (false: leave it unread and stop, e.g. the server cannot be reached).
    /// Problems with the mailbox come as <see cref="InvalidOperationException"/> with a readable message.
    /// </summary>
    public static async Task<int> RunAsync(MailTriggerSettings settings, CredentialSecret secret, Func<Dictionary<string, object?>, Task<bool>> handle, CancellationToken cancellationToken)
    {
        using var client = new ImapClient { Timeout = 60_000 };
        var security = settings.Security.ToLowerInvariant() switch
        {
            "none" => SecureSocketOptions.None,
            "starttls" => SecureSocketOptions.StartTls,
            _ => SecureSocketOptions.SslOnConnect,
        };
        try
        {
            await client.ConnectAsync(settings.Server, settings.Port, security, cancellationToken);
            if (settings.AuthType.Equals("oauth2", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(settings.Tenant) || string.IsNullOrWhiteSpace(settings.Mailbox))
                {
                    throw new InvalidOperationException("Microsoft 365 sign-in needs the tenant and the mailbox address");
                }
                var token = await MailOAuth.TokenAsync(settings.Tenant, secret.Username, secret.Password, cancellationToken);
                await client.AuthenticateAsync(new SaslMechanismOAuth2(settings.Mailbox, token), cancellationToken);
            }
            else
            {
                await client.AuthenticateAsync(secret.Username, secret.Password, cancellationToken);
            }
        }
        catch (AuthenticationException)
        {
            throw new InvalidOperationException($"The mail server {settings.Server} did not accept the sign-in of '{secret.Username}'");
        }
        catch (DslRuntimeException exception)
        {
            throw new InvalidOperationException(exception.Message, exception);
        }
        catch (Exception exception) when (exception is System.Net.Sockets.SocketException or SslHandshakeException or ImapProtocolException or IOException)
        {
            throw new InvalidOperationException($"Could not reach the mail server {settings.Server}:{settings.Port}: {exception.Message}", exception);
        }

        IMailFolder folder;
        try
        {
            folder = settings.Folder.Trim().Equals("INBOX", StringComparison.OrdinalIgnoreCase) ? client.Inbox : await client.GetFolderAsync(settings.Folder.Trim(), cancellationToken);
        }
        catch (FolderNotFoundException)
        {
            throw new InvalidOperationException($"Mail folder not found: {settings.Folder}");
        }
        await folder.OpenAsync(FolderAccess.ReadWrite, cancellationToken);

        SearchQuery query = SearchQuery.NotSeen;
        if (!string.IsNullOrWhiteSpace(settings.FromContains)) query = query.And(SearchQuery.FromContains(settings.FromContains.Trim()));
        if (!string.IsNullOrWhiteSpace(settings.SubjectContains)) query = query.And(SearchQuery.SubjectContains(settings.SubjectContains.Trim()));
        // Oldest first, so tasks start in the order the mails arrived.
        var ids = (await folder.SearchAsync(query, cancellationToken)).OrderBy(id => id.Id).Take(MaxPerCheck).ToList();

        var handled = 0;
        foreach (var id in ids)
        {
            var message = await folder.GetMessageAsync(id, cancellationToken);
            var record = Mailbox.ToRecord(message, id.Id, isRead: false);
            record["Folder"] = folder.FullName;
            if (!await handle(record)) break;
            await folder.AddFlagsAsync(id, MessageFlags.Seen, silent: true, cancellationToken);
            handled++;
        }
        await client.DisconnectAsync(quit: true, cancellationToken);
        return handled;
    }
}
