using Botream.Agent.Execution.Engine;

namespace Botream.Agent.Execution.Variables;

/// <summary>A global value as the server sends it: the text written on the Global values page and its type.</summary>
public sealed record GlobalValue(string Name, string Type, string Value);

/// <summary>
/// <c>$Global$</c>: the platform's global values (<c>$Global.InvoiceFolder$</c>), the same in every
/// task of a run. The server sends them when the run starts; they are converted to their types here.
/// </summary>
public static class GlobalValues
{
    public const string Name = "Global";

    /// <summary>The record of a run; a value that does not convert stays text and is reported through <paramref name="warn"/>.</summary>
    public static Dictionary<string, object?> Build(IEnumerable<GlobalValue> values, Action<string>? warn = null)
    {
        var record = ValueConverter.NewRecord();
        foreach (var global in values)
        {
            try
            {
                record[global.Name] = ValueConverter.ToType(global.Value, global.Type);
            }
            catch (Exception exception) when (exception is DslRuntimeException or FormatException or InvalidCastException or OverflowException)
            {
                record[global.Name] = global.Value;
                warn?.Invoke($"Global value '{global.Name}' is not a valid {global.Type}; it is used as text: {exception.Message}");
            }
        }
        return record;
    }
}
