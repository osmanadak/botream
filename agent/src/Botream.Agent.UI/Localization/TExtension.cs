using System.Windows.Markup;

namespace Botream.Agent.UI.Localization;

/// <summary>
/// XAML access to <see cref="Loc.T(string)"/>: <c>Text="{loc:T Save and connect}"</c>, or quoted when
/// the text has a comma, an equals sign or braces: <c>{loc:T 'Running for {0}'}</c>.
/// </summary>
[MarkupExtensionReturnType(typeof(string))]
public sealed class TExtension : MarkupExtension
{
    public TExtension()
    {
    }

    public TExtension(string text) => Text = text;

    /// <summary>The English text (the key).</summary>
    [ConstructorArgument("text")]
    public string Text { get; set; } = string.Empty;

    /// <inheritdoc />
    public override object ProvideValue(IServiceProvider serviceProvider) => Loc.T(Text);
}
