namespace Botream.Agent.Updates;

/// <summary>The newest agent installer the server offers (GET /api/agents/update).</summary>
public sealed record AgentUpdateInfo(bool AutoUpdate, AgentInstaller? Installer);

/// <param name="Signature">The build's signature of the package (its .sig, <see cref="UpdatePackageSignature"/>); servers before 0.1.10 send none.</param>
public sealed record AgentInstaller(string FileName, string Version, string Url, long SizeBytes, string Sha256, string? Signature = null);

public enum UpdateDecision
{
    /// <summary>Up to date, switched off, or nothing offered.</summary>
    None,

    /// <summary>A newer version exists but a task runs: ask again soon.</summary>
    WaitUntilIdle,

    /// <summary>Tried this version recently and it did not take: leave it for a while.</summary>
    RecentlyFailed,

    Install,
}

/// <summary>Whether the service should install what the server offers now.</summary>
public static class UpdatePolicy
{
    /// <summary>How long a version that did not install is left alone before the next try.</summary>
    public static readonly TimeSpan RetryFailedAfter = TimeSpan.FromHours(6);

    public static UpdateDecision Decide(Version current, AgentUpdateInfo? info, bool busy, (Version Version, DateTimeOffset At)? lastAttempt, DateTimeOffset now)
    {
        if (info is not { AutoUpdate: true, Installer: { } installer } || !Version.TryParse(installer.Version, out var offered)) return UpdateDecision.None;
        if (Normalize(offered) <= Normalize(current)) return UpdateDecision.None;
        if (lastAttempt is { } attempt && Normalize(attempt.Version) == Normalize(offered) && now - attempt.At < RetryFailedAfter) return UpdateDecision.RecentlyFailed;
        return busy ? UpdateDecision.WaitUntilIdle : UpdateDecision.Install;
    }

    /// <summary>1.2 and 1.2.0.0 are the same version.</summary>
    public static Version Normalize(Version version) =>
        new(version.Major, Math.Max(version.Minor, 0), Math.Max(version.Build, 0), Math.Max(version.Revision, 0));
}
