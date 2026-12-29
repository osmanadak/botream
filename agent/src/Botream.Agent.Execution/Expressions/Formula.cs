using System.Text.RegularExpressions;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Expressions;

/// <summary>
/// Formulas in values (Excel is the model): a param the server lists in
/// <see cref="Core.Models.CommandNode.Formulas"/> holds a text that starts with <c>=</c> and is
/// calculated when the command runs, e.g. <c>=$price$ * 1.2</c>, <c>=round($total$ * 0.18, 2)</c>,
/// <c>="Order " &amp; $id$ &amp; " is ready"</c>, <c>=if($amount$ &gt; 1000, "Large", "Small")</c>.
/// </summary>
/// <remarks>
/// <para>
/// The grammar, the functions and the error messages follow the editor's TypeScript implementation
/// (packages/shared/src/dsl/formulas.ts); tests/shared-tests/fixtures/formula-cases.json is checked
/// by both test suites.
/// </para>
/// <para>
/// Culture rules: numbers written in a formula use the invariant culture (a dot before the
/// decimals, no thousands separators), and numbers become text the invariant way too (<c>1.5</c>,
/// trailing zeros dropped). Text read as a number (<c>"12.5"</c>) is read the invariant way.
/// Only <c>format</c>/<c>text</c> and <c>value</c> take a culture, as an optional last value
/// (<c>format($total$, "#,##0.00", "tr-TR")</c>, <c>value("1.234,56", "tr-TR")</c>).
/// </para>
/// </remarks>
public static partial class Formula
{
    /// <summary>True when the raw value is a formula (its text starts with <c>=</c>).</summary>
    public static bool IsFormula(string? raw) => raw is not null && raw.StartsWith('=');

    /// <summary>
    /// Calculates a formula (with its leading <c>=</c>). The result keeps its type: a decimal, text,
    /// a bool, a <see cref="DateTime"/>, null, or what a variable holds.
    /// </summary>
    /// <exception cref="DslRuntimeException">
    /// A syntax or calculation error, as <c>"=$a$ / 0: division by zero (position 6)"</c>.
    /// </exception>
    public static object? Evaluate(string formula, TaskExecutionContext context)
    {
        try
        {
            var node = FormulaParser.Parse(formula);
            return new FormulaEvaluator(context).Evaluate(node);
        }
        catch (FormulaError error)
        {
            throw new DslRuntimeException($"{formula}: {error.Message} (position {error.Start + 1})");
        }
    }

    /// <summary>Checks a formula's syntax without calculating it; null when it is fine, else the message.</summary>
    public static string? SyntaxError(string formula)
    {
        try
        {
            FormulaParser.Parse(formula);
            return null;
        }
        catch (FormulaError error)
        {
            return $"{formula}: {error.Message} (position {error.Start + 1})";
        }
    }

    [GeneratedRegex(@"\G\$[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*\$")]
    internal static partial Regex Reference();

    [GeneratedRegex(@"\G\$[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*")]
    internal static partial Regex OpenReference();

    [GeneratedRegex(@"\G[0-9]+(?:\.[0-9]+)?")]
    internal static partial Regex Number();

    [GeneratedRegex(@"\G[A-Za-z_][A-Za-z0-9_]*")]
    internal static partial Regex Name();
}

/// <summary>A formula problem at a position (0 is the <c>=</c>).</summary>
internal sealed class FormulaError(string message, int start, int end) : Exception(message)
{
    public int Start { get; } = start;

    public int End { get; } = end;
}
