using System.Collections;
using System.Globalization;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Expressions;

/// <summary>Calculates a parsed formula (see <see cref="Formula"/>); errors are <see cref="FormulaError"/>s.</summary>
internal sealed class FormulaEvaluator(TaskExecutionContext context)
{
    private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;

    /// <summary>The decimal without trailing zeros (<c>120.0</c> → <c>120</c>), as numbers print in the editor.</summary>
    public static decimal Normalize(decimal value) => value / 1.000000000000000000000000000000000m;

    private static FormulaError Fail(FormulaNode node, string message) => new(message, node.Start, node.End);

    /// <summary>Text of a value: decimals without trailing zeros, everything else as <see cref="ValueConverter.ToText"/>.</summary>
    public static string Text(object? value) => value is decimal number ? Normalize(number).ToString(Invariant) : ValueConverter.ToText(value);

    private static bool IsBlank(object? value) => value is null || (value is string text && string.IsNullOrWhiteSpace(text));

    private static bool IsList(object? value) => value is IList;

    private static bool TryNumber(object? value, out decimal number)
    {
        number = 0;
        return value is not (null or bool or DateTime) && ValueConverter.TryToNumber(value, out number);
    }

    public object? Evaluate(FormulaNode node)
    {
        switch (node)
        {
            case NumberNode number:
                return number.Value;
            case TextNode text:
                return Guard(node, () => context.Interpolate(text.Value));
            case BooleanNode boolean:
                return boolean.Value;
            case NullNode:
                return null;
            case ReferenceNode reference:
                return Guard(node, () => context.ResolveReference(reference.Text));
            case UnaryNode unary:
                var operand = Evaluate(unary.Operand);
                if (unary.Operator == "not") return !ValueConverter.IsTruthy(operand);
                var value = Arithmetic(unary, unary.Operator, operand);
                return unary.Operator == "-" ? Normalize(-value) : value;
            case BinaryNode binary:
                return Binary(binary);
            case CallNode call:
                return Call(call);
            default:
                throw Fail(node, "unexpected formula part");
        }
    }

    /// <summary>Errors of variables and references (not defined, no such property…) at the node.</summary>
    private static object? Guard(FormulaNode node, Func<object?> resolve)
    {
        try
        {
            return resolve();
        }
        catch (DslRuntimeException error)
        {
            throw Fail(node, error.Message);
        }
    }

    /// <summary>A number for + - * / %: empty counts as 0.</summary>
    private static decimal Arithmetic(FormulaNode node, string op, object? value)
    {
        if (IsBlank(value)) return 0m;
        if (TryNumber(value, out var number)) return number;
        throw Fail(node, $"'{op}' needs numbers, got '{Text(value)}'{(op == "+" ? " (join text with &)" : string.Empty)}");
    }

    private object? Binary(BinaryNode node)
    {
        var op = node.Operator;
        if (op == "and") return ValueConverter.IsTruthy(Evaluate(node.Left)) && ValueConverter.IsTruthy(Evaluate(node.Right));
        if (op == "or") return ValueConverter.IsTruthy(Evaluate(node.Left)) || ValueConverter.IsTruthy(Evaluate(node.Right));
        var left = Evaluate(node.Left);
        var right = Evaluate(node.Right);
        if (op == "&") return Text(left) + Text(right);
        if (op is "=" or "==" or "!=" or "<>" or "<" or ">" or "<=" or ">=") return Compare(left, op, right);
        var a = Arithmetic(node, op, left);
        var b = Arithmetic(node, op, right);
        if (op is "/" or "%" && b == 0) throw Fail(node, "division by zero");
        try
        {
            return Normalize(op switch
            {
                "+" => a + b,
                "-" => a - b,
                "*" => a * b,
                "/" => a / b,
                _ => Modulo(a, b),
            });
        }
        catch (OverflowException)
        {
            throw Fail(node, "number is too large");
        }
    }

    private static decimal Modulo(decimal a, decimal b) => a - b * Math.Floor(a / b);

    /// <summary>
    /// Dates chronologically, true/false as text (ignoring case), numbers (and number text)
    /// numerically, everything else as ordinal text. Empty is empty text.
    /// </summary>
    public static bool Compare(object? left, string op, object? right)
    {
        var a = left ?? string.Empty;
        var b = right ?? string.Empty;
        int order;
        if (a is DateTime x && b is DateTime y) order = x.CompareTo(y);
        else if (a is bool || b is bool) order = Text(a).Equals(Text(b), StringComparison.OrdinalIgnoreCase) ? 0 : 1;
        else if (TryNumber(a, out var m) && TryNumber(b, out var n)) order = m.CompareTo(n);
        else order = string.CompareOrdinal(Text(a), Text(b));
        order = Math.Sign(order);
        return op switch
        {
            "=" or "==" => order == 0,
            "!=" or "<>" => order != 0,
            "<" => order < 0,
            ">" => order > 0,
            "<=" => order <= 0,
            _ => order >= 0,
        };
    }

    private object? Call(CallNode node)
    {
        var name = node.Name;
        var nodes = node.Args;
        // Lazy: only what is needed is calculated.
        switch (name)
        {
            case "if":
                return ValueConverter.IsTruthy(Evaluate(nodes[0])) ? Evaluate(nodes[1]) : nodes.Count > 2 ? Evaluate(nodes[2]) : null;
            case "iferror":
                try
                {
                    return Evaluate(nodes[0]);
                }
                catch (Exception error) when (error is FormulaError or DslRuntimeException)
                {
                    return Evaluate(nodes[1]);
                }
            case "and":
                return nodes.All(arg => ValueConverter.IsTruthy(Evaluate(arg)));
            case "or":
                return nodes.Any(arg => ValueConverter.IsTruthy(Evaluate(arg)));
        }

        var args = nodes.Select(Evaluate).ToList();
        try
        {
            return new FunctionCall(node, args).Run();
        }
        catch (FormulaError)
        {
            throw;
        }
        catch (OverflowException)
        {
            throw Fail(node, "number is too large");
        }
        catch (ArgumentOutOfRangeException)
        {
            throw Fail(node, "the date is out of range");
        }
    }

    /// <summary>One call of a function whose values are calculated.</summary>
    private sealed class FunctionCall(CallNode node, List<object?> args)
    {
        private string Name => node.Name;

        private object? Arg(int index) => index < args.Count ? args[index] : null;

        private bool Has(int index) => index < args.Count;

        private string TextArg(int index) => Text(Arg(index));

        private decimal Number(object? value)
        {
            if (IsBlank(value)) return 0m;
            if (TryNumber(value, out var number)) return number;
            throw Fail(node, $"{Name}() needs a number, got '{Text(value)}'");
        }

        private decimal NumberArg(int index) => Number(Arg(index));

        private int Whole(int index)
        {
            var number = NumberArg(index);
            if (number != decimal.Truncate(number)) throw Fail(node, $"{Name}() needs a whole number, got {Text(number)}");
            if (number is > int.MaxValue or < int.MinValue) throw Fail(node, "number is too large");
            return (int)number;
        }

        private int Count(int index, int fallback)
        {
            var value = Has(index) ? Whole(index) : fallback;
            if (value < 0) throw Fail(node, $"{Name}() needs a count of 0 or more, got {value}");
            return value;
        }

        private int Digits(int index) => Has(index) ? Whole(index) : 0;

        private DateTime Date(int index)
        {
            var value = Arg(index);
            if (value is DateTime date) return date;
            if (value is string text && TryParseDate(text, out date)) return date;
            throw Fail(node, $"{Name}() needs a date, got '{Text(value)}'");
        }

        private CultureInfo? Culture(int index)
        {
            if (!Has(index)) return null;
            var name = TextArg(index).Trim();
            if (name.Length == 0) return null;
            try
            {
                return CultureInfo.GetCultureInfo(name, predefinedOnly: true);
            }
            catch (CultureNotFoundException)
            {
                throw Fail(node, $"unknown culture '{name}'");
            }
        }

        public object? Run()
        {
            switch (Name)
            {
                case "upper":
                    return TextArg(0).ToUpperInvariant();
                case "lower":
                    return TextArg(0).ToLowerInvariant();
                case "proper":
                    return Proper(TextArg(0));
                case "trim":
                    return TextArg(0).Trim();
                case "len":
                    return Arg(0) is ICollection items ? (decimal)items.Count : TextArg(0).Length;
                case "left":
                {
                    var text = TextArg(0);
                    return text[..Math.Min(Count(1, 1), text.Length)];
                }
                case "right":
                {
                    var text = TextArg(0);
                    var take = Math.Min(Count(1, 1), text.Length);
                    return text[(text.Length - take)..];
                }
                case "mid":
                {
                    var text = TextArg(0);
                    var start = Whole(1);
                    if (start < 1) throw Fail(node, $"mid() starts at character 1 or later, got {start}");
                    var count = Count(2, 0);
                    if (start - 1 >= text.Length) return string.Empty;
                    return text.Substring(start - 1, Math.Min(count, text.Length - start + 1));
                }
                case "replace":
                case "substitute":
                {
                    var find = TextArg(1);
                    return find.Length == 0 ? TextArg(0) : TextArg(0).Replace(find, TextArg(2), StringComparison.Ordinal);
                }
                case "contains":
                    return TextArg(0).Contains(TextArg(1), StringComparison.Ordinal);
                case "startswith":
                    return TextArg(0).StartsWith(TextArg(1), StringComparison.Ordinal);
                case "endswith":
                    return TextArg(0).EndsWith(TextArg(1), StringComparison.Ordinal);
                case "concat":
                    return string.Concat(args.Select(Text));
                case "format":
                case "text":
                    return Format(Arg(0), TextArg(1), Culture(2));
                case "round":
                    return Round(NumberArg(0), Digits(1));
                case "roundup":
                    return RoundAway(NumberArg(0), Digits(1), up: true);
                case "rounddown":
                    return RoundAway(NumberArg(0), Digits(1), up: false);
                case "abs":
                    return Math.Abs(NumberArg(0));
                case "min":
                case "max":
                {
                    var values = args.SelectMany(value => IsList(value) ? ((IList)value!).Cast<object?>() : new[] { value }).Select(Number).ToList();
                    if (values.Count == 0) throw Fail(node, $"{Name}() has no numbers");
                    return Name == "min" ? values.Min() : values.Max();
                }
                case "int":
                    return Math.Floor(NumberArg(0));
                case "mod":
                {
                    var divisor = NumberArg(1);
                    if (divisor == 0) throw Fail(node, "division by zero");
                    return Normalize(Modulo(NumberArg(0), divisor));
                }
                case "power":
                    return Power(NumberArg(0), NumberArg(1));
                case "sqrt":
                {
                    var value = NumberArg(0);
                    if (value < 0) throw Fail(node, "sqrt() needs a number of 0 or more");
                    return Normalize((decimal)Math.Sqrt((double)value));
                }
                case "value":
                case "tonumber":
                {
                    if (Arg(0) is decimal number) return number;
                    var culture = Name == "value" ? Culture(1) : null;
                    if (culture is null) return Normalize(NumberArg(0));
                    return decimal.TryParse(TextArg(0).Trim(), NumberStyles.Number | NumberStyles.Float, culture, out var parsed)
                        ? Normalize(parsed)
                        : throw Fail(node, $"{Name}() needs a number, got '{TextArg(0)}'");
                }
                case "totext":
                    return TextArg(0);
                case "today":
                    return DateTime.Today;
                case "now":
                    return DateTime.Now;
                case "date":
                {
                    var parts = Enumerable.Range(0, args.Count).Select(Whole).ToArray();
                    int Part(int index, int fallback) => index < parts.Length ? parts[index] : fallback;
                    var (year, month, day, hour, minute, second) = (parts[0], parts[1], parts[2], Part(3, 0), Part(4, 0), Part(5, 0));
                    var valid = year is >= 1 and <= 9999 && month is >= 1 and <= 12 && day >= 1 && day <= DateTime.DaysInMonth(year, month)
                        && hour is >= 0 and <= 23 && minute is >= 0 and <= 59 && second is >= 0 and <= 59;
                    if (!valid) throw Fail(node, "date() is not a valid date");
                    return new DateTime(year, month, day, hour, minute, second);
                }
                case "adddays":
                    return Date(0).AddDays((double)NumberArg(1));
                case "addhours":
                    return Date(0).AddHours((double)NumberArg(1));
                case "addminutes":
                    return Date(0).AddMinutes((double)NumberArg(1));
                case "addmonths":
                    return Date(0).AddMonths(Whole(1));
                case "addyears":
                    return Date(0).AddMonths(checked(Whole(1) * 12));
                case "year":
                    return (decimal)Date(0).Year;
                case "month":
                    return (decimal)Date(0).Month;
                case "day":
                    return (decimal)Date(0).Day;
                case "hour":
                    return (decimal)Date(0).Hour;
                case "minute":
                    return (decimal)Date(0).Minute;
                case "weekday":
                {
                    var day = (int)Date(0).DayOfWeek;
                    return (decimal)(day == 0 ? 7 : day);
                }
                case "datediff":
                {
                    var start = Date(0);
                    var end = Date(1);
                    return DateDiff(start, end, Has(2) ? TextArg(2).Trim().ToLowerInvariant() : "days");
                }
                case "not":
                    return !ValueConverter.IsTruthy(Arg(0));
                case "isempty":
                    return Arg(0) switch
                    {
                        null => true,
                        string text => string.IsNullOrWhiteSpace(text),
                        ICollection collection => collection.Count == 0,
                        _ => false,
                    };
                default:
                    throw Fail(node, $"unknown function '{Name}'");
            }
        }

        private string Format(object? value, string format, CultureInfo? culture)
        {
            var provider = culture ?? Invariant;
            try
            {
                if (TryNumber(value, out var number)) return number.ToString(format, provider);
                if (value is DateTime date || (value is string text && TryParseDate(text, out date))) return date.ToString(format, provider);
            }
            catch (FormatException)
            {
                throw Fail(node, $"{Name}(): \"{format}\" is not a format");
            }
            throw Fail(node, $"{Name}() needs a number or a date, got '{Text(value)}'");
        }

        private decimal DateDiff(DateTime start, DateTime end, string unit)
        {
            var ticks = (end - start).Ticks;
            switch (unit)
            {
                case "days":
                    return ticks / TimeSpan.TicksPerDay;
                case "hours":
                    return ticks / TimeSpan.TicksPerHour;
                case "minutes":
                    return ticks / TimeSpan.TicksPerMinute;
                case "seconds":
                    return ticks / TimeSpan.TicksPerSecond;
                case "months":
                case "years":
                {
                    var months = (end.Year - start.Year) * 12 + end.Month - start.Month;
                    // Within the month: compare day and time of day.
                    static TimeSpan Rest(DateTime date) => date - new DateTime(date.Year, date.Month, 1);
                    if (months > 0 && Rest(end) < Rest(start)) months--;
                    if (months < 0 && Rest(end) > Rest(start)) months++;
                    return unit == "months" ? months : months / 12;
                }
                default:
                    throw Fail(node, "datediff() unit is days, hours, minutes, seconds, months or years");
            }
        }

        private decimal Power(decimal number, decimal exponent)
        {
            if (number == 0 && exponent < 0) throw Fail(node, "division by zero");
            if (exponent == decimal.Truncate(exponent) && Math.Abs(exponent) <= 100)
            {
                var result = 1m;
                for (var i = 0; i < Math.Abs(exponent); i++) result *= number;
                return Normalize(exponent < 0 ? 1m / result : result);
            }
            var power = Math.Pow((double)number, (double)exponent);
            if (double.IsNaN(power)) throw Fail(node, "power() has no real result for these numbers");
            if (double.IsInfinity(power)) throw Fail(node, "number is too large");
            return Normalize((decimal)power);
        }
    }

    private static decimal Round(decimal value, int digits)
    {
        if (digits >= 0) return Normalize(Math.Round(value, Math.Min(digits, 28), MidpointRounding.AwayFromZero));
        var factor = Pow10(-digits);
        return Normalize(Math.Round(value / factor, 0, MidpointRounding.AwayFromZero) * factor);
    }

    /// <summary>roundup (away from zero) or rounddown (toward zero).</summary>
    private static decimal RoundAway(decimal value, int digits, bool up)
    {
        var factor = digits >= 0 ? Pow10(digits) : 1m / Pow10(-digits);
        var scaled = Math.Abs(value) * factor;
        var rounded = (up ? Math.Ceiling(scaled) : Math.Floor(scaled)) / factor;
        return Normalize(Math.Sign(value) * rounded);
    }

    private static decimal Pow10(int digits)
    {
        var result = 1m;
        for (var i = 0; i < digits; i++) result *= 10;
        return result;
    }

    private static string Proper(string text)
    {
        var chars = text.ToCharArray();
        var previousLetter = false;
        for (var i = 0; i < chars.Length; i++)
        {
            var letter = char.IsLetter(chars[i]);
            if (letter) chars[i] = previousLetter ? char.ToLowerInvariant(chars[i]) : char.ToUpperInvariant(chars[i]);
            previousLetter = letter;
        }
        return new string(chars);
    }

    /// <summary>Dates written as text: <c>now</c>, <c>2026-09-30</c>, <c>2026-09-30 14:30</c>… (invariant culture).</summary>
    private static bool TryParseDate(string text, out DateTime date)
    {
        var trimmed = text.Trim();
        if (trimmed.Equals("now", StringComparison.OrdinalIgnoreCase))
        {
            date = DateTime.Now;
            return true;
        }
        return DateTime.TryParse(trimmed, Invariant, DateTimeStyles.None, out date);
    }
}
