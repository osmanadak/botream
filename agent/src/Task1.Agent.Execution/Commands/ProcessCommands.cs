using System.Diagnostics;
using Task1.Agent.Core.Interfaces;
using Task1.Agent.Core.Models;
using Task1.Agent.Execution.Context;
using Task1.Agent.Execution.Engine;

namespace Task1.Agent.Execution.Commands;

/// <summary>
/// <c>run --program --arguments --workingdir --waitforexit --timeout --captureoutput --output</c>.
/// By default the program is started and the task goes on (a program such as Notepad stays open);
/// <c>--waitforexit:true</c> or <c>--captureoutput:true</c> wait for it to exit. The output is the
/// exit code, the captured standard output or, without waiting, the process id.
/// </summary>
public sealed class RunExecutor : ICommandExecutor
{
    public string CommandType => "run";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var capture = command.Bool(context, "captureoutput", false);
        var wait = command.Bool(context, "waitforexit", false) || capture;
        var info = new ProcessStartInfo(command.Text(context, "program"))
        {
            Arguments = command.Param("arguments") is null ? string.Empty : command.Text(context, "arguments"),
            // Shell execution also opens documents and URLs; capturing output needs a direct start.
            UseShellExecute = !capture,
            RedirectStandardOutput = capture,
            RedirectStandardError = capture,
            CreateNoWindow = capture,
        };
        if (command.Param("workingdir") is not null)
        {
            info.WorkingDirectory = Path.GetFullPath(command.Text(context, "workingdir"));
            if (!Directory.Exists(info.WorkingDirectory)) throw new DslRuntimeException($"Working directory not found: {info.WorkingDirectory}");
        }

        Process? process;
        try
        {
            process = Process.Start(info);
        }
        catch (System.ComponentModel.Win32Exception exception)
        {
            throw new DslRuntimeException($"Could not start '{info.FileName}': {exception.Message}");
        }

        using (process)
        {
            if (!wait || process is null)
            {
                // Documents opened in an already running app have no process of their own.
                Web.SetOutput(command, context, process is null ? null : (decimal)process.Id);
                return;
            }

            var stdout = capture ? process.StandardOutput.ReadToEndAsync(cancellationToken) : Task.FromResult(string.Empty);
            var stderr = capture ? process.StandardError.ReadToEndAsync(cancellationToken) : Task.FromResult(string.Empty);
            var timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 60));
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timer.CancelAfter(timeout);
            try
            {
                await process.WaitForExitAsync(timer.Token);
            }
            catch (OperationCanceledException)
            {
                cancellationToken.ThrowIfCancellationRequested();
                // A hidden process whose output is captured would linger unseen, so it is stopped.
                // A program with a window is left open: closing it is up to the task or the user.
                if (capture)
                {
                    process.Kill(entireProcessTree: true);
                    throw new DslRuntimeException($"'{info.FileName}' did not exit within {timeout.TotalSeconds:0.##}s and was stopped");
                }
                throw new DslRuntimeException($"'{info.FileName}' did not exit within {timeout.TotalSeconds:0.##}s (it is still running)");
            }

            var output = (await stdout).TrimEnd();
            var error = (await stderr).Trim();
            if (process.ExitCode != 0)
            {
                context.Log(ExecutionLogLevel.Warning, $"'{info.FileName}' exited with code {process.ExitCode}{(error.Length > 0 ? $": {error}" : string.Empty)}");
            }
            Web.SetOutput(command, context, capture ? output : (decimal)process.ExitCode);
        }
    }
}

/// <summary>
/// <c>runtask --name:"Other" --inputName:value --outputNameTo:variable</c>. The called task runs
/// with its own variables and sessions; only the mapped outputs come back.
/// </summary>
public sealed class RunTaskExecutor(Func<ExecutionEngine> engine, ITaskResolver? resolver = null) : ICommandExecutor
{
    /// <summary>Guards against tasks that call each other forever.</summary>
    public const int MaxCallDepth = 20;

    private static readonly HashSet<string> ReservedParams = new(StringComparer.OrdinalIgnoreCase) { "name", "retry", "retryinterval" };

    public string CommandType => "runtask";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var name = command.Text(context, "name");
        if (resolver is null) throw new CommandNotSupportedException("runtask needs the called tasks, which this agent was not given");
        if (context.CallDepth >= MaxCallDepth) throw new DslRuntimeException($"runtask is nested more than {MaxCallDepth} levels deep (do tasks call each other?)");
        var task = await resolver.ResolveAsync(name, cancellationToken) ?? throw new DslRuntimeException($"Task '{name}' not found");

        var inputs = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
        var outputs = new List<(string Output, string Variable)>();
        foreach (var (key, raw) in command.Params)
        {
            if (ReservedParams.Contains(key)) continue;
            if (key.Length > 2 && key.EndsWith("To", StringComparison.Ordinal)) outputs.Add((key[..^2], raw));
            else inputs[key] = context.Evaluate(raw);
        }

        context.Log(ExecutionLogLevel.Info, $"Calling task '{task.Name}'");
        var result = await engine().RunAsync(task.Commands, context.CreateChild(inputs), cancellationToken);
        switch (result.Status)
        {
            case ExecutionStatus.Cancelled:
                throw new OperationCanceledException(cancellationToken);
            case ExecutionStatus.Failed:
                var error = result.Error!;
                throw new DslRuntimeException($"Task '{task.Name}' failed at line {error.CommandLine?.ToString() ?? "?"}: {error.Message}");
        }

        foreach (var (output, variable) in outputs)
        {
            if (!result.Outputs.TryGetValue(output, out var value))
            {
                throw new DslRuntimeException($"Task '{task.Name}' has no output named '{output}'");
            }
            context.SetVariable(variable, value);
        }
        context.Log(ExecutionLogLevel.Info, $"Task '{task.Name}' finished");
    }
}
