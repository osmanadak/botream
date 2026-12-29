using Botream.Agent.Hosting;
using Botream.Agent.Updates;

namespace Botream.Agent.Execution.Tests;

public class AgentUpdaterTests
{
    private static readonly DateTimeOffset Now = new(2026, 9, 27, 12, 0, 0, TimeSpan.Zero);
    private static readonly Version Current = new(0, 1, 0);

    private static AgentUpdateInfo Offer(string version, bool autoUpdate = true) =>
        new(autoUpdate, new AgentInstaller($"Botream-Agent-{version}.msi", version, $"/downloads/Botream-Agent-{version}.msi", 100, "ab"));

    [Theory]
    [InlineData("0.1.1", UpdateDecision.Install)]
    [InlineData("0.2.0", UpdateDecision.Install)]
    [InlineData("0.1.0", UpdateDecision.None)]
    [InlineData("0.0.9", UpdateDecision.None)]
    [InlineData("not-a-version", UpdateDecision.None)]
    public void Installs_only_newer_versions(string offered, UpdateDecision expected)
    {
        Assert.Equal(expected, UpdatePolicy.Decide(Current, Offer(offered), busy: false, lastAttempt: null, Now));
    }

    [Fact]
    public void A_signed_agent_installs_only_packages_of_its_own_publisher()
    {
        static string? Signed(string file) => file switch { "botream.msi" => "CN=Botream", "other.msi" => "CN=Someone else", _ => null };
        // Unsigned agent (no code-signing certificate yet): the SHA-256 check alone.
        Assert.Null(UpdateSignature.Check(null, "unsigned.msi", Signed));
        Assert.Null(UpdateSignature.Check("CN=Botream", "botream.msi", Signed));
        Assert.Contains("not signed", UpdateSignature.Check("CN=Botream", "unsigned.msi", Signed));
        Assert.Contains("CN=Someone else", UpdateSignature.Check("CN=Botream", "other.msi", Signed));
    }

    [Fact]
    public void Installs_only_packages_the_build_signed()
    {
        using var build = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        using var other = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var trusted = build.ExportSubjectPublicKeyInfoPem();
        var sha = new string('c', 64);
        AgentInstaller Package(string? signature, string version = "0.2.0") => new($"Botream-Agent-{version}.msi", version, "/downloads/x", 4096, sha, signature);

        var signature = UpdatePackageSignature.Sign(build, "Botream-Agent-0.2.0.msi", "0.2.0", sha, 4096);
        Assert.Null(UpdatePackageCheck.Problem(Package(signature), sha, 4096, trusted));
        // Changed bytes (another hash or size), no signature, another key, or the signature of another version.
        Assert.Contains("not valid", UpdatePackageCheck.Problem(Package(signature), new string('d', 64), 4096, trusted));
        Assert.Contains("not valid", UpdatePackageCheck.Problem(Package(signature), sha, 4097, trusted));
        Assert.Contains("without its signature", UpdatePackageCheck.Problem(Package(null), sha, 4096, trusted));
        Assert.Contains("not valid", UpdatePackageCheck.Problem(Package(UpdatePackageSignature.Sign(other, "Botream-Agent-0.2.0.msi", "0.2.0", sha, 4096)), sha, 4096, trusted));
        Assert.Contains("not valid", UpdatePackageCheck.Problem(Package(UpdatePackageSignature.Sign(build, "Botream-Agent-0.2.1.msi", "0.2.1", sha, 4096)), sha, 4096, trusted));
        Assert.Contains("not valid", UpdatePackageCheck.Problem(Package("not base64!"), sha, 4096, trusted));
        Assert.Contains("not named", UpdatePackageCheck.Problem(new AgentInstaller("setup.msi", "0.2.0", "/downloads/x", 4096, sha, signature), sha, 4096, trusted));
    }

    [Fact]
    public void Reads_signatures_the_server_makes()
    {
        // Made with Node's crypto (the server's updateSignatureMessage), so both sides sign the same text.
        const string publicKey = """
            -----BEGIN PUBLIC KEY-----
            MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEll4LrYoUUeFnxae+kYOG94DFp8O+
            sj9o2STtx9+sOlW6qtIvCTbz3AVU5cWQe2WSxU0Od7MdHYcIBh6PwQEFVw==
            -----END PUBLIC KEY-----
            """;
        const string signature = "lKaoJHfpamE7lcKPSRjmyNVSOEz0CFgU+oRu1Bb3AB2HHy7R8FWF0H+eKXhuL/siqB3ueVSOqf/BZ+u9LqOUPQ==";
        var sha = string.Concat(Enumerable.Repeat("AB", 32));
        Assert.True(UpdatePackageSignature.Verify(signature, "Botream-Agent-1.2.3.msi", "1.2.3", sha, 4096, publicKey));
        Assert.False(UpdatePackageSignature.Verify(signature, "Botream-Agent-1.2.3.msi", "1.2.3", sha, 4095, publicKey));
    }

    [Fact]
    public void Trusts_the_key_the_build_signs_with()
    {
        var canonical = File.ReadAllText(Path.Combine(RepositoryRoot(), "installer", "update-signing-public-key.pem"));
        static string Bare(string pem) => string.Concat(pem.Where(c => !char.IsWhiteSpace(c)));
        Assert.Equal(Bare(canonical), Bare(UpdatePackageSignature.PublicKeyPem));
    }

    private static string RepositoryRoot()
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder is not null && !File.Exists(Path.Combine(folder.FullName, "pnpm-workspace.yaml"))) folder = folder.Parent;
        return folder?.FullName ?? throw new DirectoryNotFoundException("The repository root was not found");
    }

    [Fact]
    public void An_unsigned_file_has_no_publisher()
    {
        var file = Path.Combine(Path.GetTempPath(), $"botream-unsigned-{Guid.NewGuid():N}.msi");
        File.WriteAllText(file, "not a package");
        try
        {
            Assert.Null(UpdateSignature.Publisher(file));
        }
        finally
        {
            File.Delete(file);
        }
    }

    [Fact]
    public void Does_nothing_when_switched_off_or_nothing_is_offered()
    {
        Assert.Equal(UpdateDecision.None, UpdatePolicy.Decide(Current, Offer("0.2.0", autoUpdate: false), false, null, Now));
        Assert.Equal(UpdateDecision.None, UpdatePolicy.Decide(Current, new AgentUpdateInfo(true, null), false, null, Now));
        Assert.Equal(UpdateDecision.None, UpdatePolicy.Decide(Current, null, false, null, Now));
    }

    [Fact]
    public void Waits_while_a_task_runs()
    {
        Assert.Equal(UpdateDecision.WaitUntilIdle, UpdatePolicy.Decide(Current, Offer("0.2.0"), busy: true, null, Now));
    }

    [Fact]
    public void Leaves_a_version_that_did_not_install_alone_for_a_while()
    {
        var attempt = (new Version(0, 2, 0, 0), Now.AddHours(-1));
        Assert.Equal(UpdateDecision.RecentlyFailed, UpdatePolicy.Decide(Current, Offer("0.2.0"), false, attempt, Now));
        Assert.Equal(UpdateDecision.Install, UpdatePolicy.Decide(Current, Offer("0.2.1"), false, attempt, Now));
        Assert.Equal(UpdateDecision.Install, UpdatePolicy.Decide(Current, Offer("0.2.0"), false, attempt, Now + UpdatePolicy.RetryFailedAfter));
    }

    [Fact]
    public void Sees_a_running_task_in_any_session_through_the_named_event()
    {
        Assert.False(ExecutionBusySignal.IsBusy());
        using (new EventWaitHandle(false, EventResetMode.ManualReset, ExecutionBusySignal.Name))
        {
            Assert.True(ExecutionBusySignal.IsBusy());
        }
        Assert.False(ExecutionBusySignal.IsBusy());
    }
}
