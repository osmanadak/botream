using System.Net.Http.Json;
using System.Text.Json;
using MailKit;
using MailKit.Security;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Commands;

/// <summary>
/// OAuth 2.0 sign-in for Microsoft 365 mailboxes (<c>mail --authtype:oauth2</c>), where basic
/// authentication is switched off. The task uses an app registration with application
/// permissions (IMAP.AccessAsApp / SMTP.SendAsApp granted to the mailbox): the credential holds
/// the application (client) id as user name and the client secret as password, <c>--tenant</c>
/// the directory, <c>--mailbox</c> the address worked on. A token is fetched per command.
/// </summary>
internal static class MailOAuth
{
    public const string Office365Scope = "https://outlook.office365.com/.default";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30) };

    /// <summary>Where tokens come from; tests point it at a fake server.</summary>
    internal static Func<string, string> TokenUrl { get; set; } = tenant => $"https://login.microsoftonline.com/{Uri.EscapeDataString(tenant)}/oauth2/v2.0/token";

    /// <summary>
    /// The XOAUTH2 sign-in for the mailbox, with a token fetched for the app registration (the
    /// credential). Done before connecting, so missing settings fail before the server is contacted.
    /// </summary>
    public static async Task<SaslMechanismOAuth2> SignInAsync(CommandNode command, TaskExecutionContext context, CredentialSecret application, string mailbox, CancellationToken cancellationToken)
    {
        if (command.Param("tenant") is null) throw new DslRuntimeException("--authtype:oauth2 needs --tenant (the Microsoft 365 directory, e.g. contoso.onmicrosoft.com or its id)");
        if (string.IsNullOrWhiteSpace(mailbox)) throw new DslRuntimeException("--authtype:oauth2 needs --mailbox (the address whose mailbox is used)");
        var token = await TokenAsync(command.Text(context, "tenant").Trim(), application.Username, application.Password, cancellationToken);
        context.Secrets.Add(token);
        return new SaslMechanismOAuth2(mailbox, token);
    }

    /// <summary>Signs the client in with the token; a refusal says what to grant in Microsoft 365.</summary>
    public static async Task AuthenticateAsync(IMailService client, SaslMechanismOAuth2 signIn, CancellationToken cancellationToken)
    {
        try
        {
            await client.AuthenticateAsync(signIn, cancellationToken);
        }
        catch (AuthenticationException exception)
        {
            throw new DslRuntimeException($"Microsoft 365 did not let the application into the mailbox {signIn.Credentials.UserName}: {exception.Message}. Grant it IMAP.AccessAsApp / SMTP.SendAsApp and register the service principal for the mailbox (New-ServicePrincipal, Add-MailboxPermission)", exception)
            {
                Retryable = false,
            };
        }
    }

    /// <summary>Client-credentials token for the Office 365 mail endpoint.</summary>
    internal static async Task<string> TokenAsync(string tenant, string clientId, string clientSecret, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(clientId) || string.IsNullOrWhiteSpace(clientSecret))
        {
            throw new DslRuntimeException("--authtype:oauth2 needs a credential whose user name is the application (client) id and whose password is the client secret");
        }
        using var request = new HttpRequestMessage(HttpMethod.Post, TokenUrl(tenant))
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "client_credentials",
                ["client_id"] = clientId,
                ["client_secret"] = clientSecret,
                ["scope"] = Office365Scope,
            }),
        };
        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request, cancellationToken);
        }
        catch (HttpRequestException exception)
        {
            throw new DslRuntimeException($"Could not reach the Microsoft sign-in service: {exception.Message}");
        }
        using (response)
        {
            JsonElement body;
            try
            {
                body = await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: cancellationToken);
            }
            catch (JsonException)
            {
                throw new DslRuntimeException($"The Microsoft sign-in service answered {(int)response.StatusCode} without a token");
            }
            if (!response.IsSuccessStatusCode || !body.TryGetProperty("access_token", out var token) || token.GetString() is not { Length: > 0 } value)
            {
                var description = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("error_description", out var text) ? text.GetString() : null;
                // The secret never appears in the message; Microsoft's descriptions do not echo it.
                throw new DslRuntimeException($"Microsoft 365 refused the application sign-in for tenant '{tenant}': {description?.Split('\n')[0].Trim() ?? $"HTTP {(int)response.StatusCode}"}");
            }
            return value;
        }
    }
}
