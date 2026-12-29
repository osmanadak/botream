using System;
using System.Diagnostics;
using System.Linq;
using System.Text;

namespace Botream.Agent.Setup
{
    /// <summary>Runs the installed Botream.Agent.exe administration commands; secrets go through standard input.</summary>
    internal static class AgentExe
    {
        /// <summary>
        /// <paramref name="arguments"/> are passed as separate arguments, each quoted for the C runtime's
        /// parser, so a value with quotes or backslashes cannot add arguments of its own.
        /// </summary>
        public static int Run(string executable, string[] arguments, string? secret, out string output)
        {
            var start = new ProcessStartInfo(executable, string.Join(" ", arguments.Select(Quote)))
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

        /// <summary>
        /// One argument as CommandLineToArgvW reads it back: quoted, inner quotes escaped, and
        /// backslashes doubled where they come before a quote (the .NET Core ArgumentList rules).
        /// </summary>
        public static string Quote(string argument)
        {
            if (argument.Length > 0 && argument.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return argument;
            var builder = new StringBuilder("\"");
            var backslashes = 0;
            foreach (var c in argument)
            {
                if (c == '\\')
                {
                    backslashes++;
                    continue;
                }
                if (c == '"')
                {
                    builder.Append('\\', backslashes * 2 + 1).Append('"');
                }
                else
                {
                    builder.Append('\\', backslashes).Append(c);
                }
                backslashes = 0;
            }
            return builder.Append('\\', backslashes * 2).Append('"').ToString();
        }
    }
}
