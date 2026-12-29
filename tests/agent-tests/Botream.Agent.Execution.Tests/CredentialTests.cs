using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

public sealed class CredentialTests
{
    private const string Password = "Hunter2-secret!";

    private sealed class FakeVault : ICredentialProvider
    {
        public List<(string Vault, string Credential)> Requests { get; } = [];

        public Task<CredentialSecret> GetAsync(string vault, string credential, CancellationToken cancellationToken)
        {
            Requests.Add((vault, credential));
            return credential == "missing"
                ? throw new InvalidOperationException($"Credential '{credential}' not found in vault '{vault}'")
                : Task.FromResult(new CredentialSecret("erp.bot", Password));
        }
    }

    private static Engine.ExecutionEngine EngineWith(ICredentialProvider? vault) => new(
        [new SetExecutor(vault), new LogExecutor(), new OutputExecutor(), new CommentExecutor()],
        new Expressions.ConditionEvaluator(),
        Microsoft.Extensions.Logging.Abstractions.NullLogger<Engine.ExecutionEngine>.Instance);

    [Fact]
    public async Task Resolves_credentials_and_masks_the_password_everywhere()
    {
        var vault = new FakeVault();
        var (result, context, log) = await RunAsync(
        [
            Cmd("output", P("name", "leak"), P("type", "string")),
            Cmd("set", P("name", "erp"), P("type", "credential"), P("vault", "Production"), P("credential", "ERP Bot")),
            Cmd("log", P("message", "User $erp.Username$ logs in with $erp.Password$")),
            Cmd("log", P("message", "Whole record: $erp$")),
            Cmd("set", P("name", "leak"), P("value", "pw=$erp.Password$")),
        ], engine: EngineWith(vault));

        Assert.Equal(ExecutionStatus.Completed, result.Status);
        Assert.Equal([("Production", "ERP Bot")], vault.Requests);
        // The task itself can use the real value...
        Assert.Equal(Password, ((Dictionary<string, object?>)context.GetVariable("erp")!)["Password"]);
        // ...but nothing that leaves the run contains it.
        Assert.All(log.Messages(), message => Assert.DoesNotContain(Password, message));
        Assert.Contains("User erp.bot logs in with ***", log.Messages());
        Assert.Equal("pw=***", result.Outputs["leak"]);
    }

    [Fact]
    public async Task Masks_the_password_in_errors_and_error_variables()
    {
        var (failed, _, failedLog) = await RunAsync(
        [
            Cmd("set", P("name", "erp"), P("type", "credential"), P("vault", "Production"), P("credential", "ERP Bot")),
            Cmd("set", P("name", "n"), P("type", "number"), P("value", "$erp.Password$")),
        ], engine: EngineWith(new FakeVault()));
        Assert.Equal(ExecutionStatus.Failed, failed.Status);
        Assert.DoesNotContain(Password, failed.Error!.Message);
        Assert.All(failedLog.Messages(), message => Assert.DoesNotContain(Password, message));

        var (handled, context, _) = await RunAsync(
        [
            Cmd("set", P("name", "erp"), P("type", "credential"), P("vault", "Production"), P("credential", "ERP Bot")),
            Block("try", [], [Cmd("set", P("name", "n"), P("type", "number"), P("value", "$erp.Password$"))], Clause("catch", [P("error", "error"), P("errormessage", "why")])),
        ], engine: EngineWith(new FakeVault()));
        Assert.Equal(ExecutionStatus.Completed, handled.Status);
        Assert.DoesNotContain(Password, (string)context.GetVariable("why")!);
        Assert.DoesNotContain(Password, (string)((Dictionary<string, object?>)context.GetVariable("error")!)["Message"]!);
    }

    [Fact]
    public async Task Vault_errors_and_missing_server_fail_clearly()
    {
        var (missing, _, _) = await RunAsync(
            [Cmd("set", P("name", "x"), P("type", "credential"), P("vault", "Production"), P("credential", "missing"))],
            engine: EngineWith(new FakeVault()));
        Assert.Contains("Credential 'missing' not found in vault 'Production'", missing.Error!.Message);

        var (offline, _, _) = await RunAsync(
        [
            Cmd("set", P("name", "x"), P("type", "credential"), P("vault", "Production"), P("credential", "ERP Bot")),
            Cmd("log", P("message", "$x.Password$")),
        ], engine: EngineWith(null));
        Assert.Contains("vault credentials need a connection to the Botream server", offline.Error!.Message);
    }

    [Fact]
    public void Registry_masks_longest_secrets_first_and_ignores_tiny_values()
    {
        var registry = new SecretRegistry();
        registry.Add("abc");
        registry.Add("secret");
        registry.Add("secret-extended");
        Assert.Equal("*** and *** abc", registry.Redact("secret-extended and secret abc"));
        Assert.Equal(new Dictionary<string, object?> { ["a"] = "x***" }, registry.RedactValue(new Dictionary<string, object?> { ["a"] = "xsecret" }));
    }
}
