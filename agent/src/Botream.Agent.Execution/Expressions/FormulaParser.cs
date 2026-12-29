using System.Globalization;

namespace Botream.Agent.Execution.Expressions;

internal enum FormulaTokenKind { Number, Text, Reference, Name, Operator, Paren, Separator }

internal readonly record struct FormulaToken(FormulaTokenKind Kind, string Text, int Start, int End);

/// <summary>A node of a parsed formula; positions are offsets in the whole value (0 is the <c>=</c>).</summary>
internal abstract record FormulaNode(int Start, int End);

internal sealed record NumberNode(decimal Value, int Start, int End) : FormulaNode(Start, End);

internal sealed record TextNode(string Value, int Start, int End) : FormulaNode(Start, End);

internal sealed record BooleanNode(bool Value, int Start, int End) : FormulaNode(Start, End);

internal sealed record NullNode(int Start, int End) : FormulaNode(Start, End);

internal sealed record ReferenceNode(string Text, int Start, int End) : FormulaNode(Start, End);

internal sealed record UnaryNode(string Operator, FormulaNode Operand, int Start, int End) : FormulaNode(Start, End);

internal sealed record BinaryNode(string Operator, FormulaNode Left, FormulaNode Right, int Start, int End) : FormulaNode(Start, End);

internal sealed record CallNode(string Name, IReadOnlyList<FormulaNode> Args, int Start, int End) : FormulaNode(Start, End);

/// <summary>A function formulas can use, with how many values it takes.</summary>
internal sealed record FormulaFunction(string Name, int MinArgs, int MaxArgs);

/// <summary>
/// Parses formulas (see <see cref="Formula"/>). Grammar, keywords and function names case-insensitive:
/// <code>
/// formula  := '=' or
/// or       := and ('or' and)*
/// and      := not ('and' not)*
/// not      := 'not' not | compare
/// compare  := concat (('=' | '==' | '!=' | '&lt;&gt;' | '&lt;' | '&gt;' | '&lt;=' | '&gt;=') concat)?
/// concat   := additive ('&amp;' additive)*
/// additive := multiply (('+' | '-') multiply)*
/// multiply := unary (('*' | '/' | '%') unary)*
/// unary    := ('-' | '+') unary | primary
/// primary  := number | "text" | $reference$ | true | false | null | name '(' args? ')' | '(' or ')'
/// args     := or ((',' | ';') or)*
/// </code>
/// Unknown functions and wrong numbers of values are syntax errors.
/// </summary>
internal sealed class FormulaParser
{
    private const int Many = int.MaxValue;

    /// <summary>The functions, in the editor's order (which also decides "did you mean" ties).</summary>
    public static readonly FormulaFunction[] Functions =
    [
        new("upper", 1, 1), new("lower", 1, 1), new("proper", 1, 1), new("trim", 1, 1), new("len", 1, 1),
        new("left", 1, 2), new("right", 1, 2), new("mid", 3, 3), new("replace", 3, 3), new("substitute", 3, 3),
        new("contains", 2, 2), new("startswith", 2, 2), new("endswith", 2, 2), new("concat", 1, Many),
        new("format", 2, 3), new("text", 2, 3),
        new("round", 1, 2), new("roundup", 1, 2), new("rounddown", 1, 2), new("abs", 1, 1), new("min", 1, Many),
        new("max", 1, Many), new("int", 1, 1), new("mod", 2, 2), new("power", 2, 2), new("sqrt", 1, 1), new("value", 1, 2),
        new("today", 0, 0), new("now", 0, 0), new("date", 3, 6), new("adddays", 2, 2), new("addmonths", 2, 2),
        new("addyears", 2, 2), new("addhours", 2, 2), new("addminutes", 2, 2), new("year", 1, 1), new("month", 1, 1),
        new("day", 1, 1), new("hour", 1, 1), new("minute", 1, 1), new("weekday", 1, 1), new("datediff", 2, 3),
        new("if", 2, 3), new("and", 1, Many), new("or", 1, Many), new("not", 1, 1), new("isempty", 1, 1), new("iferror", 2, 2),
        new("tonumber", 1, 1), new("totext", 1, 1),
    ];

    private static readonly Dictionary<string, FormulaFunction> ByName = Functions.ToDictionary(function => function.Name, StringComparer.OrdinalIgnoreCase);

    private static readonly string[] Operators = ["<=", ">=", "<>", "!=", "==", "=", "<", ">", "+", "-", "*", "/", "%", "&"];

    private static readonly HashSet<string> Comparisons = ["=", "==", "!=", "<>", "<", ">", "<=", ">="];

    private readonly List<FormulaToken> _tokens;
    private readonly string _formula;
    private int _position;

    private FormulaParser(List<FormulaToken> tokens, string formula)
    {
        _tokens = tokens;
        _formula = formula;
    }

    /// <summary>Parses a formula with its leading <c>=</c>; throws <see cref="FormulaError"/>.</summary>
    public static FormulaNode Parse(string formula)
    {
        if (!Formula.IsFormula(formula)) throw new FormulaError("a formula starts with '='", 0, 1);
        return new FormulaParser(Tokenize(formula), formula).ParseFormula();
    }

    private static List<FormulaToken> Tokenize(string formula)
    {
        var tokens = new List<FormulaToken>();
        var index = 1;
        while (index < formula.Length)
        {
            var c = formula[index];
            if (char.IsWhiteSpace(c))
            {
                index++;
                continue;
            }
            var start = index;
            if (c == '"')
            {
                var end = index + 1;
                for (;;)
                {
                    var quote = formula.IndexOf('"', end);
                    if (quote < 0) throw new FormulaError("the text is missing its closing quote (\")", start, formula.Length);
                    if (quote + 1 < formula.Length && formula[quote + 1] == '"')
                    {
                        end = quote + 2;
                        continue;
                    }
                    end = quote + 1;
                    break;
                }
                tokens.Add(new(FormulaTokenKind.Text, formula[start..end], start, end));
                index = end;
                continue;
            }
            if (c == '$')
            {
                var reference = Formula.Reference().Match(formula, index);
                if (reference.Success)
                {
                    tokens.Add(new(FormulaTokenKind.Reference, reference.Value, start, start + reference.Length));
                    index += reference.Length;
                    continue;
                }
                var open = Formula.OpenReference().Match(formula, index);
                throw open.Success
                    ? new FormulaError($"variables are written between dollar signs: {open.Value}$", start, start + open.Length)
                    : new FormulaError("unexpected '$' (variables are written as $name$)", start, start + 1);
            }
            var number = Formula.Number().Match(formula, index);
            if (number.Success)
            {
                tokens.Add(new(FormulaTokenKind.Number, number.Value, start, start + number.Length));
                index += number.Length;
                continue;
            }
            var name = Formula.Name().Match(formula, index);
            if (name.Success)
            {
                tokens.Add(new(FormulaTokenKind.Name, name.Value, start, start + name.Length));
                index += name.Length;
                continue;
            }
            if (c is '(' or ')')
            {
                tokens.Add(new(FormulaTokenKind.Paren, c.ToString(), start, start + 1));
                index++;
                continue;
            }
            if (c is ',' or ';')
            {
                tokens.Add(new(FormulaTokenKind.Separator, c.ToString(), start, start + 1));
                index++;
                continue;
            }
            var op = Operators.FirstOrDefault(candidate => string.CompareOrdinal(formula, index, candidate, 0, candidate.Length) == 0);
            if (op is not null)
            {
                tokens.Add(new(FormulaTokenKind.Operator, op, start, start + op.Length));
                index += op.Length;
                continue;
            }
            throw new FormulaError(c == '\'' ? "text goes in double quotes: \"…\"" : $"unexpected '{c}'", start, start + 1);
        }
        return tokens;
    }

    private FormulaToken? Peek => _position < _tokens.Count ? _tokens[_position] : null;

    private FormulaToken Next() => _tokens[_position++];

    private bool IsOperator(params string[] operators) => Peek is { Kind: FormulaTokenKind.Operator } token && operators.Contains(token.Text);

    private bool IsName(string name) => Peek is { Kind: FormulaTokenKind.Name } token && token.Text.Equals(name, StringComparison.OrdinalIgnoreCase);

    private bool IsOpenParen(int offset = 0) =>
        _position + offset < _tokens.Count && _tokens[_position + offset] is { Kind: FormulaTokenKind.Paren, Text: "(" };

    private bool IsCloseParen() => Peek is { Kind: FormulaTokenKind.Paren, Text: ")" };

    private FormulaNode ParseFormula()
    {
        if (_tokens.Count == 0) throw new FormulaError("a formula needs something after '='", 0, _formula.Length);
        var node = ParseOr();
        if (Peek is { } extra)
        {
            throw new FormulaError(extra.Text == ")" ? "unexpected ')' (no '(' to close)" : $"unexpected '{extra.Text}'", extra.Start, extra.End);
        }
        return node;
    }

    private FormulaNode ParseOr()
    {
        var left = ParseAnd();
        while (IsName("or"))
        {
            var token = Next();
            left = new BinaryNode("or", left, ParseAnd(), token.Start, token.End);
        }
        return left;
    }

    private FormulaNode ParseAnd()
    {
        var left = ParseNot();
        while (IsName("and"))
        {
            var token = Next();
            left = new BinaryNode("and", left, ParseNot(), token.Start, token.End);
        }
        return left;
    }

    private FormulaNode ParseNot()
    {
        // `not(` is the function, `not x` the keyword.
        if (IsName("not") && !IsOpenParen(1))
        {
            var token = Next();
            return new UnaryNode("not", ParseNot(), token.Start, token.End);
        }
        return ParseCompare();
    }

    private FormulaNode ParseCompare()
    {
        var left = ParseConcat();
        if (Peek is not { Kind: FormulaTokenKind.Operator } token || !Comparisons.Contains(token.Text)) return left;
        _position++;
        return new BinaryNode(token.Text, left, ParseConcat(), token.Start, token.End);
    }

    private FormulaNode ParseConcat()
    {
        var left = ParseAdditive();
        while (IsOperator("&"))
        {
            var token = Next();
            left = new BinaryNode("&", left, ParseAdditive(), token.Start, token.End);
        }
        return left;
    }

    private FormulaNode ParseAdditive()
    {
        var left = ParseMultiply();
        while (IsOperator("+", "-"))
        {
            var token = Next();
            left = new BinaryNode(token.Text, left, ParseMultiply(), token.Start, token.End);
        }
        return left;
    }

    private FormulaNode ParseMultiply()
    {
        var left = ParseUnary();
        while (IsOperator("*", "/", "%"))
        {
            var token = Next();
            left = new BinaryNode(token.Text, left, ParseUnary(), token.Start, token.End);
        }
        return left;
    }

    private FormulaNode ParseUnary()
    {
        if (IsOperator("-", "+"))
        {
            var token = Next();
            return new UnaryNode(token.Text, ParseUnary(), token.Start, token.End);
        }
        return ParsePrimary();
    }

    private FormulaNode ParsePrimary()
    {
        if (Peek is not { } token) throw new FormulaError("the formula ends too early: a value is missing", _formula.Length, _formula.Length + 1);
        _position++;
        var (start, end) = (token.Start, token.End);
        switch (token.Kind)
        {
            case FormulaTokenKind.Number:
                return new NumberNode(FormulaEvaluator.Normalize(decimal.Parse(token.Text, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture)), start, end);
            case FormulaTokenKind.Text:
                return new TextNode(token.Text[1..^1].Replace("\"\"", "\""), start, end);
            case FormulaTokenKind.Reference:
                return new ReferenceNode(token.Text, start, end);
            case FormulaTokenKind.Paren:
                if (token.Text == ")") throw new FormulaError("unexpected ')': a value is missing", start, end);
                var inner = ParseOr();
                ExpectClose(token);
                return inner;
            case FormulaTokenKind.Name:
                return ParseName(token);
            default:
                throw new FormulaError($"unexpected '{token.Text}': a value is missing", start, end);
        }
    }

    private void ExpectClose(FormulaToken open)
    {
        if (IsCloseParen())
        {
            _position++;
            return;
        }
        throw Peek is { } token
            ? new FormulaError($"expected ')' or ',' but found '{token.Text}'", token.Start, token.End)
            : new FormulaError("missing ')'", open.Start, open.End);
    }

    private FormulaNode ParseName(FormulaToken token)
    {
        var lower = token.Text.ToLowerInvariant();
        var (start, end) = (token.Start, token.End);
        if (IsOpenParen())
        {
            var open = Next();
            if (!ByName.TryGetValue(lower, out var definition))
            {
                var hint = Suggest(lower, Functions.Select(function => function.Name));
                throw new FormulaError($"unknown function '{token.Text}'{(hint is null ? string.Empty : $" (did you mean {hint}?)")}", start, end);
            }
            var args = new List<FormulaNode>();
            if (!IsCloseParen())
            {
                for (;;)
                {
                    args.Add(ParseOr());
                    if (Peek is not { Kind: FormulaTokenKind.Separator }) break;
                    _position++;
                }
            }
            var close = Peek;
            ExpectClose(open);
            if (args.Count < definition.MinArgs || args.Count > definition.MaxArgs)
            {
                throw new FormulaError($"{definition.Name}() takes {ArgumentCount(definition)}, got {args.Count}", start, close?.End ?? end);
            }
            return new CallNode(definition.Name, args, start, end);
        }
        if (lower is "true" or "false") return new BooleanNode(lower == "true", start, end);
        if (lower == "null") return new NullNode(start, end);
        if (ByName.ContainsKey(lower)) throw new FormulaError($"{lower} is a function: write {lower}(…)", start, end);
        throw new FormulaError($"unknown name '{token.Text}': text goes in quotes (\"{token.Text}\") and variables between dollar signs (${token.Text}$)", start, end);
    }

    /// <summary>"1 value", "1 or 2 values", "3 to 6 values", "at least 1 value", "no values".</summary>
    private static string ArgumentCount(FormulaFunction definition)
    {
        static string Values(int count) => $"{count} value{(count == 1 ? string.Empty : "s")}";
        var (min, max) = (definition.MinArgs, definition.MaxArgs);
        if (max == 0) return "no values";
        if (max == Many) return $"at least {Values(min)}";
        if (min == max) return Values(min);
        return max == min + 1 ? $"{min} or {Values(max)}" : $"{min} to {Values(max)}";
    }

    /// <summary>The closest candidate within a small edit distance (as the editor's "did you mean").</summary>
    private static string? Suggest(string input, IEnumerable<string> candidates)
    {
        string? best = null;
        var bestDistance = int.MaxValue;
        foreach (var candidate in candidates)
        {
            var distance = EditDistance(input, candidate.ToLowerInvariant());
            if (distance <= Math.Max(1, candidate.Length / 3) && distance < bestDistance)
            {
                best = candidate;
                bestDistance = distance;
            }
        }
        return best;
    }

    /// <summary>Optimal string alignment distance (a swap of two neighbours is one edit).</summary>
    private static int EditDistance(string a, string b)
    {
        var rows = new int[a.Length + 1, b.Length + 1];
        for (var i = 0; i <= a.Length; i++) rows[i, 0] = i;
        for (var j = 0; j <= b.Length; j++) rows[0, j] = j;
        for (var i = 1; i <= a.Length; i++)
        {
            for (var j = 1; j <= b.Length; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                var distance = Math.Min(Math.Min(rows[i - 1, j] + 1, rows[i, j - 1] + 1), rows[i - 1, j - 1] + cost);
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) distance = Math.Min(distance, rows[i - 2, j - 2] + 1);
                rows[i, j] = distance;
            }
        }
        return rows[a.Length, b.Length];
    }
}
