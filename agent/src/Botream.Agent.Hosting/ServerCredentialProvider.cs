using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Hosting;

/// <summary>The execution the current async flow belongs to (set by <see cref="ExecutionHost"/>).</summary>
public static class ExecutionScope
{
    private static readonly AsyncLocal<string?> Current = new();

    public static string? ExecutionId
    {
        get => Current.Value;
        set => Current.Value = value;
    }
}

/// <summary>
/// Reads vault credentials from the server for the running execution. The server checks that this
/// agent runs the execution and that the user who started it may use the vault, and audits it.
/// The connection is resolved at call time (it depends on the engine, which depends on this).
/// </summary>
public sealed class ServerCredentialProvider(IServiceProvider services) : ICredentialProvider
{
    public const string RequestEvent = "credential:get";

    public async Task<CredentialSecret> GetAsync(string vault, string credential, CancellationToken cancellationToken)
    {
        var executionId = ExecutionScope.ExecutionId
            ?? throw new InvalidOperationException("Credentials can only be read while the agent runs a task from the server");
        var connection = services.GetRequiredService<AgentConnection>();
        var reply = await connection.RequestAsync(RequestEvent, new { executionId, vault, credential }, cancellationToken)
            ?? throw new InvalidOperationException($"Could not read credential '{credential}': the server did not answer");

        if (!reply.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
        {
            var reason = reply.TryGetProperty("reason", out var text) ? text.GetString() : null;
            throw new InvalidOperationException(reason ?? $"Credential '{credential}' could not be read");
        }
        return new CredentialSecret(
            reply.TryGetProperty("username", out var username) ? username.GetString() ?? string.Empty : string.Empty,
            reply.GetProperty("password").GetString() ?? string.Empty);
    }
}
