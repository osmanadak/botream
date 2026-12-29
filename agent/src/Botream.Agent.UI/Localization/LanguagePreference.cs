using System.IO;
using System.Text.Json;

namespace Botream.Agent.UI.Localization;

/// <summary>
/// The tray app's language choice, kept per Windows user in <c>%LOCALAPPDATA%\Botream\ui.json</c>
/// (next to a per-user agent's <c>agent.json</c>). It is not part of the agent settings because an
/// installed agent's settings belong to the machine and only administrators may change them, while
/// every user of the machine picks their own language.
/// </summary>
public sealed class LanguagePreference(string path)
{
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    /// <summary>The current Windows user's preference file.</summary>
    public static LanguagePreference ForCurrentUser() =>
        new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream", "ui.json"));

    /// <summary>The stored choice; <see cref="UiLanguage.Automatic"/> when none was made or the file cannot be read.</summary>
    public UiLanguage Load()
    {
        try
        {
            if (!File.Exists(path)) return UiLanguage.Automatic;
            var stored = JsonSerializer.Deserialize<Stored>(File.ReadAllText(path));
            return FromCode(stored?.Language);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException)
        {
            return UiLanguage.Automatic;
        }
    }

    /// <summary>Stores the choice.</summary>
    /// <exception cref="IOException">The file could not be written.</exception>
    /// <exception cref="UnauthorizedAccessException">The file could not be written.</exception>
    public void Save(UiLanguage language)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, JsonSerializer.Serialize(new Stored { Language = ToCode(language) }, JsonOptions));
    }

    private static UiLanguage FromCode(string? code) => code?.ToLowerInvariant() switch
    {
        "en" => UiLanguage.English,
        "tr" => UiLanguage.Turkish,
        _ => UiLanguage.Automatic,
    };

    private static string ToCode(UiLanguage language) => language switch
    {
        UiLanguage.English => "en",
        UiLanguage.Turkish => "tr",
        _ => "auto",
    };

    private sealed class Stored
    {
        public string? Language { get; set; }
    }
}
