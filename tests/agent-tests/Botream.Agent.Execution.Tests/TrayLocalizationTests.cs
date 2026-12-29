using System.Globalization;
using Botream.Agent.UI.Localization;

namespace Botream.Agent.Execution.Tests;

/// <summary>The tray app's localizer: English keys, Turkish texts, English fallback and placeholders.</summary>
public sealed class TrayLocalizationTests : IDisposable
{
    private static readonly CultureInfo TurkishWindows = CultureInfo.GetCultureInfo("tr-TR");
    private static readonly CultureInfo EnglishWindows = CultureInfo.GetCultureInfo("en-US");

    public void Dispose() => Loc.Use(UiLanguage.English, EnglishWindows, EnglishWindows);

    /// <summary>
    /// The tray app applies the language at startup, on its UI thread, before any window: that step
    /// once threw (a WPF default registered twice) and the app closed at every start.
    /// </summary>
    [Fact]
    public void Applying_the_language_at_startup_does_not_throw()
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                Botream.Agent.UI.App.UseLanguage();
            }
            catch (Exception exception)
            {
                failure = exception;
            }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();

        Assert.Null(failure);
    }

    [Fact]
    public void English_shows_the_key_itself()
    {
        Loc.Use(UiLanguage.English, TurkishWindows, TurkishWindows);
        Assert.Equal(UiLanguage.English, Loc.Language);
        Assert.Equal("Save and connect", Loc.T("Save and connect"));
    }

    [Fact]
    public void Turkish_translates_and_falls_back_to_English()
    {
        Loc.Use(UiLanguage.Turkish, EnglishWindows, EnglishWindows);
        Assert.Equal("Kaydet ve bağlan", Loc.T("Save and connect"));
        Assert.Equal("A text nobody translated", Loc.T("A text nobody translated"));
    }

    [Fact]
    public void Placeholders_are_filled_in_the_translation()
    {
        Loc.Use(UiLanguage.Turkish, EnglishWindows, EnglishWindows);
        Assert.Equal("Rapor çalışıyor", Loc.T("Running {task}", ("task", "Rapor")));
        Assert.Equal("Satır 3 / 10", Loc.T("Line {line} of {total}", ("line", 3), ("total", 10)));
        // An untranslated text gets its values too; a value without a placeholder is ignored.
        Assert.Equal("Untranslated 5", Loc.T("Untranslated {n}", ("n", 5), ("unused", "x")));
        // Numbers use the language's format.
        Assert.Equal("1,5 sn", Loc.T("{seconds} s", ("seconds", 1.5)));
    }

    [Fact]
    public void Automatic_follows_the_Windows_language()
    {
        Assert.Equal(UiLanguage.Turkish, Loc.Resolve(UiLanguage.Automatic, TurkishWindows));
        Assert.Equal(UiLanguage.English, Loc.Resolve(UiLanguage.Automatic, CultureInfo.GetCultureInfo("de-DE")));
        Assert.Equal(UiLanguage.English, Loc.Resolve(UiLanguage.English, TurkishWindows));

        Loc.Use(UiLanguage.Automatic, TurkishWindows, TurkishWindows);
        Assert.Equal(UiLanguage.Turkish, Loc.Language);
        Assert.Equal("tr-TR", Loc.Culture.Name);
    }

    [Fact]
    public void Every_Turkish_text_keeps_the_placeholders_of_its_key()
    {
        Loc.Use(UiLanguage.Turkish, EnglishWindows, EnglishWindows);
        var placeholder = new System.Text.RegularExpressions.Regex(@"\{\w+\}");
        foreach (var key in TurkishKeys())
        {
            var expected = placeholder.Matches(key).Select(match => match.Value).Order();
            var actual = placeholder.Matches(Loc.T(key)).Select(match => match.Value).Order();
            Assert.True(expected.SequenceEqual(actual), $"Placeholders differ for \"{key}\"");
        }
    }

    [Fact]
    public void The_language_choice_is_stored()
    {
        var path = Path.Combine(Path.GetTempPath(), $"botream-ui-{Guid.NewGuid():N}", "ui.json");
        var preference = new LanguagePreference(path);
        Assert.Equal(UiLanguage.Automatic, preference.Load());
        preference.Save(UiLanguage.Turkish);
        Assert.Equal(UiLanguage.Turkish, new LanguagePreference(path).Load());
        Directory.Delete(Path.GetDirectoryName(path)!, recursive: true);
    }

    /// <summary>The dictionary's keys, read through reflection: the dictionary is internal to the tray app.</summary>
    private static IEnumerable<string> TurkishKeys()
    {
        var type = typeof(Loc).Assembly.GetType("Botream.Agent.UI.Localization.Turkish", throwOnError: true)!;
        var texts = (IReadOnlyDictionary<string, string>)type.GetField("Texts")!.GetValue(null)!;
        return texts.Keys;
    }
}
