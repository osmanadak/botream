using System;
using System.Diagnostics;
using System.Text;

namespace Task1.Agent.Setup
{
    /// <summary>Runs the installed Botream.Agent.exe administration commands; secrets go through standard input.</summary>
    internal static class AgentExe
    {
        public static int Run(string executable, string arguments, string? secret, out string output)
        {
            var start = new ProcessStartInfo(executable, arguments)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            using var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {executable}");
            if (secret is not null) process.StandardInput.WriteLine(secret);
            process.StandardInput.Close();
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(120_000))
            {
                process.Kill();
                output = "Timed out";
                return -1;
            }
            output = (stdout.Result + stderr.Result).Trim();
            return process.ExitCode;
        }
    }
}
