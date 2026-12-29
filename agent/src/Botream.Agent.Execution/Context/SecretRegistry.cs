using System.Collections;

namespace Botream.Agent.Execution.Context;

/// <summary>
/// Secrets (credential passwords) a run has seen. Everything that leaves the run as text — log
/// lines, error messages, <c>$error$</c>, task outputs — goes through <see cref="Redact(string)"/>,
/// so a password never shows up even when a task logs it by mistake. Shared with called tasks.
/// </summary>
public sealed class SecretRegistry
{
    /// <summary>Very short values would mask ordinary text everywhere; they are left alone.</summary>
    private const int MinimumLength = 4;
    public const string Mask = "***";

    private readonly object _gate = new();
    private readonly List<string> _secrets = [];

    public void Add(string? secret)
    {
        if (string.IsNullOrEmpty(secret) || secret.Length < MinimumLength) return;
        lock (_gate)
        {
            if (_secrets.Contains(secret)) return;
            _secrets.Add(secret);
            // Longest first, so a secret containing another is masked as a whole.
            _secrets.Sort((a, b) => b.Length.CompareTo(a.Length));
        }
    }

    public string Redact(string text)
    {
        lock (_gate)
        {
            foreach (var secret in _secrets)
            {
                if (text.Contains(secret, StringComparison.Ordinal)) text = text.Replace(secret, Mask, StringComparison.Ordinal);
            }
        }
        return text;
    }

    /// <summary>A copy of a value (text, record, list) with every secret masked.</summary>
    public object? RedactValue(object? value) => value switch
    {
        string text => Redact(text),
        IDictionary<string, object?> record => record.ToDictionary(pair => pair.Key, pair => RedactValue(pair.Value), StringComparer.OrdinalIgnoreCase),
        IList list => list.Cast<object?>().Select(RedactValue).ToList(),
        _ => value,
    };
}
