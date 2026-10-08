/**
 * The web app's languages. Texts are written in English in the code and wrapped in `t()`:
 * `t('Sign out')`, `t('Deleted {name}', { name })`. The English text is the key; the Turkish
 * dictionaries (`tr/*.ts`, one per area of the app) map it to Turkish. A text without a
 * translation is shown in English.
 *
 * Not translated on purpose: command names, their parameters and descriptions, DSL code and its
 * diagnostics (they are the language tasks are written in).
 *
 * The language is kept in the browser and read once at start: changing it reloads the page, so
 * texts computed when a module loads (menus, column titles) follow it too.
 */

export type Language = 'en' | 'tr';

export const LANGUAGES: readonly { value: Language; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'tr', label: 'Türkçe' },
];

const STORAGE_KEY = 'botream.language';

function readLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'tr') return stored;
  } catch {
    // Storage blocked: fall back to the browser's language.
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

const current: Language = readLanguage();

/** The language the app shows. */
export function getLanguage(): Language {
  return current;
}

/** The locale for Intl, toLocaleString and the like. */
export function getLocale(): string {
  return current === 'tr' ? 'tr-TR' : 'en-US';
}

/** Switches the language and reloads the page to show it. */
export function setLanguage(language: Language): void {
  if (language === current) return;
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    return;
  }
  document.documentElement.lang = language;
  window.location.reload();
}

type Dictionary = Readonly<Record<string, string>>;

const dictionaries = import.meta.glob<Dictionary>('./tr/*.ts', { eager: true, import: 'default' });
const turkish = new Map<string, string>();
for (const dictionary of Object.values(dictionaries)) {
  for (const [english, translation] of Object.entries(dictionary)) {
    if (translation) turkish.set(english, translation);
  }
}

export type TranslationValues = Readonly<Record<string, string | number | null | undefined>>;

/**
 * `text` in the app's language, with `{name}` placeholders replaced by `values`. Texts built at
 * run time cannot be looked up: put the changing parts in placeholders instead.
 */
export function t(text: string, values?: TranslationValues): string {
  const translated = current === 'en' ? text : (turkish.get(text) ?? text);
  if (!values) return translated;
  return translated.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name] ?? '') : match));
}

/** Whether `text` has a Turkish translation (for texts that come from the server). */
export function hasTranslation(text: string): boolean {
  return turkish.has(text);
}

if (typeof document !== 'undefined') document.documentElement.lang = current;
