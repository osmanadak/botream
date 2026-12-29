using System.Diagnostics;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Commands;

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
/// <c>process --action:exists|kill|list|waitexit</c> on running programs. <c>--name</c> is a program
/// name (<c>notepad</c> or <c>notepad.exe</c>, wildcards allowed) or a process id.
/// </summary>
public sealed class ProcessExecutor : ICommandExecutor
{
    public string CommandType => "process";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        switch (command.Required("action").ToLowerInvariant())
        {
            case "exists":
            {
                var found = Find(command.Text(context, "name"));
                Web.SetOutput(command, context, found.Count > 0, required: true);
                Release(found);
                break;
            }
            case "kill":
            {
                var name = command.Text(context, "name");
                var found = Find(name);
                var tree = command.Bool(context, "tree", false);
                var stopped = 0;
                try
                {
                    foreach (var process in found)
                    {
                        try
                        {
                            process.Kill(entireProcessTree: tree);
                            await process.WaitForExitAsync(cancellationToken).WaitAsync(TimeSpan.FromSeconds(10), cancellationToken);
                            stopped++;
                        }
                        catch (InvalidOperationException)
                        {
                            stopped++; // it exited by itself in the meantime
                        }
                        catch (System.ComponentModel.Win32Exception exception)
                        {
                            throw new DslRuntimeException($"Could not stop '{process.ProcessName}' (process {process.Id}): {exception.Message}");
                        }
                        catch (TimeoutException)
                        {
                            throw new DslRuntimeException($"'{process.ProcessName}' (process {process.Id}) did not stop within 10s");
                        }
                    }
                }
                finally
                {
                    Release(found);
                }
                if (stopped == 0) context.Log(ExecutionLogLevel.Warning, $"No running process matches '{name}'");
                Web.SetOutput(command, context, (decimal)stopped);
                break;
            }
            case "list":
            {
                var found = command.Param("name") is null ? Process.GetProcesses().ToList() : Find(command.Text(context, "name"));
                Web.SetOutput(command, context, found.OrderBy(process => process.ProcessName, StringComparer.OrdinalIgnoreCase).Select(process => (object?)Describe(process)).ToList(), required: true);
                Release(found);
                break;
            }
            case "waitexit":
            {
                var name = command.Text(context, "name");
                var timeout = TimeSpan.FromSeconds((double)command.Number(context, "timeout", 60));
                var deadline = DateTime.UtcNow + timeout;
                while (true)
                {
                    var found = Find(name);
                    Release(found);
                    if (found.Count == 0) break;
                    if (DateTime.UtcNow >= deadline) throw new DslRuntimeException($"'{name}' was still running after {timeout.TotalSeconds:0.##}s");
                    await Task.Delay(250, cancellationToken);
                }
                break;
            }
            default:
                throw new DslRuntimeException($"Unknown process action '{command.Param("action")}'");
        }
    }

    /// <summary>Processes with that id, or whose name matches (case-insensitive, <c>*</c> and <c>?</c> allowed, <c>.exe</c> optional).</summary>
    internal static List<Process> Find(string name)
    {
        name = name.Trim();
        if (name.Length == 0) throw new DslRuntimeException("--name is empty");
        if (int.TryParse(name, out var id))
        {
            try
            {
                var process = Process.GetProcessById(id);
                return process.HasExited ? [] : [process];
            }
            catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
            {
                return [];
            }
        }

        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name = name[..^4];
        var pattern = new System.Text.RegularExpressions.Regex(
            "^" + System.Text.RegularExpressions.Regex.Escape(name).Replace("\\*", ".*").Replace("\\?", ".") + "$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        var matches = new List<Process>();
        foreach (var process in Process.GetProcesses())
        {
            if (pattern.IsMatch(process.ProcessName)) matches.Add(process);
            else process.Dispose();
        }
        return matches;
    }

    private static void Release(IEnumerable<Process> processes)
    {
        foreach (var process in processes) process.Dispose();
    }

    private static Dictionary<string, object?> Describe(Process process)
    {
        // Details of system and other users' processes may be off limits; the name and id never are.
        T? Try<T>(Func<T> read)
        {
            try
            {
                return read();
            }
            catch (Exception exception) when (exception is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException)
            {
                return default;
            }
        }

        var record = Variables.ValueConverter.NewRecord();
        record["Name"] = process.ProcessName;
        record["Id"] = (decimal)process.Id;
        record["WindowTitle"] = Try(() => process.MainWindowTitle) ?? string.Empty;
        record["Path"] = Try(() => process.MainModule?.FileName) ?? string.Empty;
        record["StartTime"] = Try(() => (DateTime?)process.StartTime);
        record["MemoryMb"] = Math.Round(Try(() => process.WorkingSet64) / 1024m / 1024m, 1);
        return record;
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

    /// <summary>Params of runtask itself (and the on-error option of every command), not inputs of the called task.</summary>
    private static readonly HashSet<string> ReservedParams = new(StringComparer.OrdinalIgnoreCase) { "name", "retry", "retryinterval", "onerror", "errorto" };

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
            else inputs[key] = command.Evaluated(context, key, raw);
        }

        context.Log(ExecutionLogLevel.Info, $"Calling task '{task.Name}'");
        var result = await engine().RunAsync(task.Commands, context.CreateChild(inputs, task.HealingMode, task.Name), cancellationToken);
        switch (result.Status)
        {
            case ExecutionStatus.Cancelled:
                throw new OperationCanceledException(cancellationToken);
            case ExecutionStatus.Failed:
                var error = result.Error!;
                // The called task's variables and screen explain the failure better than the caller's.
                throw new DslRuntimeException($"Task '{task.Name}' failed at line {error.CommandLine?.ToString() ?? "?"}: {error.Message}") { Snapshot = error.Snapshot, Type = error.Type };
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
