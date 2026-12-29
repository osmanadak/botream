using System.Globalization;
using System.Text.RegularExpressions;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Expressions;

/// <summary>
/// Evaluates DSL conditions. Expression grammar (keywords case-insensitive):
/// <code>
/// or      := and ('or' and)*
/// and     := not ('and' not)*
/// not     := '!' not | compare
/// compare := operand (('=' | '!=' | '&gt;' | '&lt;' | '&gt;=' | '&lt;=' | contains | startswith | endswith | matches) operand)?
/// operand := '(' or ')' | "text" | number | true | false | null | $reference$ | bareword
/// </code>
/// Numbers compare numerically, dates chronologically, everything else as ordinal text.
/// <c>and</c>/<c>or</c> short-circuit, so <c>$x$ != null and $x.Name$ = "a"</c> is safe.
/// </summary>
/// <remarks>
/// Window conditions need <paramref name="windowProbe"/>; element and picture conditions
/// (<c>elementexists</c>, <c>desktopelementexists</c>, <c>imageexists</c> and their "not" forms)
/// need <paramref name="screenProbe"/> (the wait command).
/// </remarks>
public sealed class ConditionEvaluator(IWindowProbe? windowProbe = null, IScreenStateProbe? screenProbe = null)
{
    private static readonly string[] TextOperators = ["contains", "startswith", "endswith", "matches"];

    /// <summary>Evaluates an <c>if</c>/<c>elseif</c>/<c>loop --type:condition</c> by its params.</summary>
    /// <param name="p">The params of the command or clause.</param>
    /// <param name="context">The run.</param>
    /// <param name="cancellationToken">Stops waiting conditions.</param>
    /// <param name="formulas">The params that hold formulas (<see cref="CommandNode.Formulas"/>); null: none.</param>
    public async Task<bool> EvaluateAsync(IReadOnlyDictionary<string, string> p, TaskExecutionContext context, CancellationToken cancellationToken, IReadOnlyCollection<string>? formulas = null)
    {
        bool IsFormula(string name, string value) => formulas is not null && value.StartsWith('=') && formulas.Contains(name);
        string Raw(string name) => p.TryGetValue(name, out var value) ? value : throw new DslRuntimeException($"Missing --{name}");
        object? Value(string name) => p.TryGetValue(name, out var value) ? IsFormula(name, value) ? context.EvaluateFormula(value) : context.Evaluate(value) : null;
        string PathText(string name) => IsFormula(name, Raw(name)) ? ValueConverter.ToText(context.EvaluateFormula(Raw(name))) : context.Interpolate(Raw(name));

        var type = p.TryGetValue("type", out var t) ? t.ToLowerInvariant() : "expression";
        switch (type)
        {
            case "expression":
            case "condition": // loop --type:condition --condition:...
                return EvaluateExpression(Raw("condition"), context);
            case "string":
                return CompareText(Value("left"), p.GetValueOrDefault("operator") ?? "equals", Value("right"), p.GetValueOrDefault("ignorecase") == "true");
            case "number":
                return CompareValues(ValueConverter.ToNumber(Value("left"), "--left"), Raw("operator"), ValueConverter.ToNumber(Value("right"), "--right"));
            case "boolean":
                return ValueConverter.ToBoolean(Value("value"), "--value") == (p.GetValueOrDefault("is") != "false");
            case "fileexists":
                return PathExists(PathText("path"), files: true);
            case "filenotexists":
                return !PathExists(PathText("path"), files: true);
            case "folderexists":
                return PathExists(PathText("path"), files: false);
            case "foldernotexists":
                return !PathExists(PathText("path"), files: false);
            case "windowexists":
            case "windownotexists":
                if (windowProbe is null) throw new CommandNotSupportedException("Window conditions need desktop automation, which this agent does not provide yet");
                var timeout = TimeSpan.FromSeconds((double)ValueConverter.ToNumber(Value("timeout") ?? 0m, "--timeout"));
                var window = Commands.DesktopParams.ToWindowQuery(Value("window") ?? throw new DslRuntimeException("Missing --window"));
                // windowexists waits for it to appear, windownotexists waits for it to close.
                return await windowProbe.WaitForWindowStateAsync(window, shouldExist: type == "windowexists", timeout, cancellationToken);
            case "elementexists":
            case "elementnotexists":
                return await ScreenStateAsync(ScreenTarget.WebElement, type == "elementexists", p, formulas, context, cancellationToken);
            case "desktopelementexists":
            case "desktopelementnotexists":
                return await ScreenStateAsync(ScreenTarget.DesktopElement, type == "desktopelementexists", p, formulas, context, cancellationToken);
            case "imageexists":
            case "imagenotexists":
                return await ScreenStateAsync(ScreenTarget.Image, type == "imageexists", p, formulas, context, cancellationToken);
            default:
                throw new DslRuntimeException($"Unknown condition type '{type}'");
        }
    }

    /// <summary>
    /// A screen condition: the element or picture is there (<paramref name="shouldExist"/>) or not,
    /// waiting up to <c>--timeout</c> seconds (default 0: check once) for that state.
    /// </summary>
    private async Task<bool> ScreenStateAsync(ScreenTarget target, bool shouldExist, IReadOnlyDictionary<string, string> p, IReadOnlyCollection<string>? formulas, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        if (screenProbe is null) throw new CommandNotSupportedException("Element and picture conditions need screen automation, which this agent does not provide");
        var command = new CommandNode { Id = context.CurrentCommand?.Id ?? string.Empty, Type = "if", Params = new Dictionary<string, string>(p, StringComparer.Ordinal), Formulas = formulas?.ToList() };
        var seconds = command.Number(context, "timeout", 0);
        if (seconds < 0) throw new DslRuntimeException("--timeout cannot be negative");
        return await screenProbe.WaitForStateAsync(target, shouldExist, command, context, TimeSpan.FromSeconds((double)seconds), cancellationToken);
    }

    /// <summary>File/folder existence; the last path segment may contain * and ? wildcards.</summary>
    public static bool PathExists(string path, bool files)
    {
        if (!path.Contains('*') && !path.Contains('?')) return files ? File.Exists(path) : Directory.Exists(path);
        var directory = Path.GetDirectoryName(path);
        var pattern = Path.GetFileName(path);
        if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory)) return false;
        return files ? Directory.EnumerateFiles(directory, pattern).Any() : Directory.EnumerateDirectories(directory, pattern).Any();
    }

    private static bool CompareText(object? left, string op, object? right, bool ignoreCase)
    {
        var a = ValueConverter.ToText(left);
        var b = ValueConverter.ToText(right);
        var comparison = ignoreCase ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        return op.ToLowerInvariant() switch
        {
            "equals" => string.Equals(a, b, comparison),
            "notequals" => !string.Equals(a, b, comparison),
            "contains" => a.Contains(b, comparison),
            "notcontains" => !a.Contains(b, comparison),
            "startswith" => a.StartsWith(b, comparison),
            "endswith" => a.EndsWith(b, comparison),
            "matches" => Regex.IsMatch(a, b, ignoreCase ? RegexOptions.IgnoreCase : RegexOptions.None, TimeSpan.FromSeconds(2)),
            "isempty" => a.Length == 0,
            "isnotempty" => a.Length > 0,
            _ => throw new DslRuntimeException($"Unknown string operator '{op}'"),
        };
    }

    /// <summary>Comparison used by both typed conditions and expressions.</summary>
    public static bool CompareValues(object? left, string op, object? right)
    {
        op = op.ToLowerInvariant();
        if (TextOperators.Contains(op)) return CompareText(left, op, right, ignoreCase: false);

        if (left is null || right is null)
        {
            bool IsEmpty(object? value) => value is null || (value is string text && text.Length == 0);
            var equal = IsEmpty(left) && IsEmpty(right);
            return op switch
            {
                "=" => equal,
                "!=" => !equal,
                _ => throw new DslRuntimeException($"Cannot compare null with '{op}'"),
            };
        }

        int order;
        if (left is DateTime leftDate && right is DateTime rightDate) order = leftDate.CompareTo(rightDate);
        else if (left is bool || right is bool) order = ValueConverter.ToText(left).Equals(ValueConverter.ToText(right), StringComparison.OrdinalIgnoreCase) ? 0 : 1;
        else if (ValueConverter.TryToNumber(left, out var a) && ValueConverter.TryToNumber(right, out var b)) order = a.CompareTo(b);
        else order = string.CompareOrdinal(ValueConverter.ToText(left), ValueConverter.ToText(right));

        return op switch
        {
            "=" => order == 0,
            "!=" => order != 0,
            ">" => order > 0,
            "<" => order < 0,
            ">=" => order >= 0,
            "<=" => order <= 0,
            _ => throw new DslRuntimeException($"Unknown operator '{op}'"),
        };
    }

    // ─── Expression parser ─────────────────────────────────────────────

    public static bool EvaluateExpression(string expression, TaskExecutionContext context)
    {
        var parser = new Parser(Tokenize(expression), context, expression);
        var result = parser.ParseOr();
        parser.ExpectEnd();
        return ValueConverter.IsTruthy(result());
    }

    private enum TokenKind { Text, Number, Reference, Word, Operator, Open, Close }

    private readonly record struct Token(TokenKind Kind, string Value);

    private static List<Token> Tokenize(string input)
    {
        var tokens = new List<Token>();
        var i = 0;
        while (i < input.Length)
        {
            var c = input[i];
            if (char.IsWhiteSpace(c)) { i++; continue; }
            if (c == '(') { tokens.Add(new(TokenKind.Open, "(")); i++; continue; }
            if (c == ')') { tokens.Add(new(TokenKind.Close, ")")); i++; continue; }
            if (c == '"')
            {
                var end = input.IndexOf('"', i + 1);
                if (end < 0) throw new DslRuntimeException($"Unterminated string in condition: {input}");
                tokens.Add(new(TokenKind.Text, input[(i + 1)..end]));
                i = end + 1;
                continue;
            }
            if ("=!<>".Contains(c))
            {
                var two = i + 1 < input.Length ? input.Substring(i, 2) : string.Empty;
                var op = two is "!=" or ">=" or "<=" ? two : c.ToString();
                tokens.Add(new(TokenKind.Operator, op));
                i += op.Length;
                continue;
            }
            var start = i;
            while (i < input.Length && !char.IsWhiteSpace(input[i]) && !"=!<>()\"".Contains(input[i])) i++;
            var word = input[start..i];
            var kind = TaskExecutionContext.IsLoneReference(word) ? TokenKind.Reference
                : decimal.TryParse(word, NumberStyles.Float, CultureInfo.InvariantCulture, out _) ? TokenKind.Number
                : TokenKind.Word;
            tokens.Add(new(kind, word));
        }
        return tokens;
    }

    private sealed class Parser(List<Token> tokens, TaskExecutionContext context, string source)
    {
        private int _position;

        private Token? Peek => _position < tokens.Count ? tokens[_position] : null;

        private bool IsKeyword(string keyword) => Peek is { Kind: TokenKind.Word } token && token.Value.Equals(keyword, StringComparison.OrdinalIgnoreCase);

        public void ExpectEnd()
        {
            if (Peek is { } token) throw new DslRuntimeException($"Unexpected '{token.Value}' in condition: {source}");
        }

        public Func<object?> ParseOr()
        {
            var left = ParseAnd();
            while (IsKeyword("or"))
            {
                _position++;
                var (a, b) = (left, ParseAnd());
                left = () => ValueConverter.IsTruthy(a()) || ValueConverter.IsTruthy(b());
            }
            return left;
        }

        private Func<object?> ParseAnd()
        {
            var left = ParseNot();
            while (IsKeyword("and"))
            {
                _position++;
                var (a, b) = (left, ParseNot());
                left = () => ValueConverter.IsTruthy(a()) && ValueConverter.IsTruthy(b());
            }
            return left;
        }

        private Func<object?> ParseNot()
        {
            if (Peek is { Kind: TokenKind.Operator, Value: "!" })
            {
                _position++;
                var inner = ParseNot();
                return () => !ValueConverter.IsTruthy(inner());
            }
            return ParseCompare();
        }

        private Func<object?> ParseCompare()
        {
            var left = ParseOperand();
            string? op = Peek switch
            {
                { Kind: TokenKind.Operator, Value: not "!" } token => token.Value,
                { Kind: TokenKind.Word } token when TextOperators.Contains(token.Value.ToLowerInvariant()) => token.Value,
                _ => null,
            };
            if (op is null) return left;
            _position++;
            var right = ParseOperand();
            return () => CompareValues(left(), op, right());
        }

        private Func<object?> ParseOperand()
        {
            var token = Peek ?? throw new DslRuntimeException($"Incomplete condition: {source}");
            _position++;
            switch (token.Kind)
            {
                case TokenKind.Open:
                    var inner = ParseOr();
                    if (Peek is not { Kind: TokenKind.Close }) throw new DslRuntimeException($"Missing ')' in condition: {source}");
                    _position++;
                    return inner;
                case TokenKind.Text:
                    var text = context.Interpolate(token.Value);
                    return () => text;
                case TokenKind.Number:
                    var number = decimal.Parse(token.Value, NumberStyles.Float, CultureInfo.InvariantCulture);
                    return () => number;
                case TokenKind.Reference:
                    return () => context.ResolveReference(token.Value);
                case TokenKind.Word:
                    return token.Value.ToLowerInvariant() switch
                    {
                        "true" => () => true,
                        "false" => () => false,
                        "null" => () => null,
                        // Bare word = literal text, e.g. $status$=active; references inside it are filled in (file_$n$.txt).
                        _ => () => context.Interpolate(token.Value),
                    };
                default:
                    throw new DslRuntimeException($"Unexpected '{token.Value}' in condition: {source}");
            }
        }
    }
}
