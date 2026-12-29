using System.Globalization;

namespace Botream.Agent.UI.Localization;

/// <summary>The languages the tray app can show; <see cref="Automatic"/> follows the Windows display language.</summary>
public enum UiLanguage
{
    Automatic,
    English,
    Turkish,
}

/// <summary>
/// Translates the tray app's texts. As in the web app, the English text is the key:
/// <c>Loc.T("Save and connect")</c>, <c>Loc.T("Connected to {server}", ("server", url))</c>. A text
/// without a translation, and every text while the language is English, is shown in English.
/// The language is chosen once at startup (<see cref="Use"/>); a change applies after a restart.
/// </summary>
public static class Loc
{
    private static readonly IReadOnlyDictionary<string, string> NoTranslations = new Dictionary<string, string>();
    private static IReadOnlyDictionary<string, string> _translations = NoTranslations;

    /// <summary>The language the texts are shown in (never <see cref="UiLanguage.Automatic"/>).</summary>
    public static UiLanguage Language { get; private set; } = UiLanguage.English;

    /// <summary>
    /// The culture for dates and numbers shown in the tray app. Only the tray app's own texts use it:
    /// the process culture, which tasks parse and format values with, is left as Windows set it.
    /// </summary>
    public static CultureInfo Culture { get; private set; } = CultureInfo.CurrentCulture;

    /// <summary>The language a setting stands for: <see cref="UiLanguage.Automatic"/> is Turkish on a Turkish Windows, else English.</summary>
    public static UiLanguage Resolve(UiLanguage setting, CultureInfo windowsLanguage) => setting switch
    {
        UiLanguage.Automatic => windowsLanguage.TwoLetterISOLanguageName == "tr" ? UiLanguage.Turkish : UiLanguage.English,
        _ => setting,
    };

    /// <summary>Switches the texts and <see cref="Culture"/> to the language of <paramref name="setting"/>.</summary>
    /// <param name="setting">The user's choice.</param>
    /// <param name="windowsLanguage">The Windows display language; <see cref="CultureInfo.CurrentUICulture"/> when null.</param>
    /// <param name="windowsFormat">The Windows format settings; <see cref="CultureInfo.CurrentCulture"/> when null.</param>
    public static void Use(UiLanguage setting, CultureInfo? windowsLanguage = null, CultureInfo? windowsFormat = null)
    {
        windowsFormat ??= CultureInfo.CurrentCulture;
        Language = Resolve(setting, windowsLanguage ?? CultureInfo.CurrentUICulture);
        _translations = Language == UiLanguage.Turkish ? Turkish.Texts : NoTranslations;
        // The user's own formats when they match the language, else that language's usual ones.
        var code = Language == UiLanguage.Turkish ? "tr" : "en";
        Culture = windowsFormat.TwoLetterISOLanguageName == code
            ? windowsFormat
            : CultureInfo.GetCultureInfo(Language == UiLanguage.Turkish ? "tr-TR" : "en-US");
    }

    /// <summary>The text in the current language, or <paramref name="text"/> itself when it has no translation.</summary>
    public static string T(string text) => _translations.TryGetValue(text, out var translated) ? translated : text;

    /// <summary>
    /// The text in the current language with each <c>{name}</c> replaced by its value; numbers and
    /// dates are formatted with <see cref="Culture"/>.
    /// </summary>
    public static string T(string text, params (string Name, object? Value)[] values)
    {
        var result = T(text);
        foreach (var (name, value) in values)
        {
            var formatted = value is IFormattable formattable ? formattable.ToString(null, Culture) : value?.ToString() ?? string.Empty;
            result = result.Replace("{" + name + "}", formatted, StringComparison.Ordinal);
        }
        return result;
    }
}
