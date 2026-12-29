namespace Botream.Agent.Hosting;

/// <summary>
/// When the agent tries to connect again: exponential backoff (1 s doubling to 60 s) for network
/// problems, and a fixed long wait when the server refused this agent on purpose (retrying
/// quickly cannot help there and only floods the server's audit log).
/// </summary>
public static class ReconnectPolicy
{
    public static readonly TimeSpan InitialDelay = TimeSpan.FromSeconds(1);
    public static readonly TimeSpan MaxDelay = TimeSpan.FromSeconds(60);
    public static readonly TimeSpan RefusedDelay = TimeSpan.FromSeconds(60);

    /// <summary>Server refusals that stay true until someone changes the settings or the server.</summary>
    private static readonly string[] PermanentRefusals =
    [
        "rejected by an administrator",
        "has been deactivated",
        "Invalid agent credentials",
        "Agent connections are disabled",
        "already uses the agent name",
        // The secret this agent sends is not the one the server issued to it (or it sent none).
        IdentityMismatch,
    ];

    /// <summary>Part of the server's refusal when the agent secret does not match (AGENT_IDENTITY_MISMATCH).</summary>
    private const string IdentityMismatch = "identity does not match";

    /// <summary>The wait before attempt number <paramref name="failedAttempts"/> + 1 (1 → 1 s, 2 → 2 s, … capped at 60 s).</summary>
    public static TimeSpan DelayFor(int failedAttempts)
    {
        var exponent = Math.Clamp(failedAttempts - 1, 0, 30);
        var delay = InitialDelay * Math.Pow(2, exponent);
        return delay > MaxDelay ? MaxDelay : delay;
    }

    public static bool IsPermanentRefusal(string? message) =>
        message is not null && PermanentRefusals.Any(refusal => message.Contains(refusal, StringComparison.OrdinalIgnoreCase));

    /// <summary>What the user can do about a refusal (shown under the reason).</summary>
    public static string AdviceFor(string message) =>
        message.Contains("Invalid agent credentials", StringComparison.OrdinalIgnoreCase)
            ? "Check the registration token in Settings."
            : message.Contains(IdentityMismatch, StringComparison.OrdinalIgnoreCase)
                ? "Another installation may be using this agent's identity. Ask a Botream administrator to reset the agent's identity (Administration → Agents), then restart the agent."
            : message.Contains("already uses the agent name", StringComparison.OrdinalIgnoreCase)
                ? "Choose another agent name in Settings."
                : message.Contains("Agent connections are disabled", StringComparison.OrdinalIgnoreCase)
                    ? "Ask an administrator to set AGENT_REGISTRATION_TOKEN on the server."
                    : "Ask a Botream administrator to allow this agent (Administration → Agents).";
}
