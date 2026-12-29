using Botream.Agent.Core.Models;

namespace Botream.Agent.Execution.Tests;

public class CommandTreeTests
{
    [Fact]
    public async Task Parses_server_json_and_runs_it()
    {
        // Same shape as @botream/shared Command[] (camelCase, nested body/branches).
        const string json = """
            [
              { "id": "a", "type": "set", "params": { "name": "n", "type": "number", "value": "2" }, "line": 1 },
              {
                "id": "b", "type": "if", "params": { "type": "number", "left": "$n$", "operator": ">", "right": "1" }, "line": 2,
                "body": [ { "id": "c", "type": "log", "params": { "message": "n is $n$" }, "line": 3 } ],
                "branches": [ { "id": "d", "type": "else", "params": {}, "line": 4, "body": [] } ]
              }
            ]
            """;

        var commands = CommandTree.Parse(json);
        Assert.Equal("if", commands[1].Type);
        Assert.Equal("else", commands[1].Branches![0].Type);

        var (result, _, log) = await Dsl.RunAsync([.. commands]);
        Assert.Equal(ExecutionStatus.Completed, result.Status);
        var entry = Assert.Single(log.Entries);
        Assert.Equal("n is 2", entry.Message);
        Assert.Equal(3, entry.Line);
    }
}
