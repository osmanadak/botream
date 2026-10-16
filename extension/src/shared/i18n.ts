/**
 * The extension's languages: English and Turkish, following the browser's UI language. Texts are
 * written in English in the code and wrapped in `t()`: `t('Stop')`, `t('Clicked {name}', { name })`.
 * The English text is the key (as in the web app's client/src/i18n); a text without a Turkish
 * entry is shown in English.
 *
 * The dictionary is bundled here instead of `_locales` because the agent injects the same content
 * script into browsers a task opened, where there is no extension context and no `chrome.i18n`.
 */

export type Language = 'en' | 'tr';

/** Turkish when the language tag starts with "tr", else English. */
export function pickLanguage(...tags: readonly (string | null | undefined)[]): Language {
  const tag = tags.find((candidate) => typeof candidate === 'string' && candidate.length > 0);
  return tag?.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

/** The browser's UI language: chrome.i18n when the extension context has it, else navigator.language. */
function browserLanguage(): Language {
  let uiLanguage: string | undefined;
  try {
    // Through globalThis: in a page the agent injected into, `chrome` (or its i18n) may not exist.
    const extension = (globalThis as { chrome?: { i18n?: { getUILanguage?: () => string } } }).chrome;
    uiLanguage = extension?.i18n?.getUILanguage?.();
  } catch {
    // Orphaned or injected copy: no extension context.
  }
  return pickLanguage(uiLanguage, typeof navigator !== 'undefined' ? navigator.language : undefined);
}

const TURKISH: Readonly<Record<string, string>> = {
  // Popup ("Botream Element Capture" is the extension's name: the same in every language, as in the docs)
  'Checking…': 'Denetleniyor…',
  Capturing: 'Yakalanıyor',
  'Click an element on the page. Press Esc to cancel.': 'Sayfada bir elemente tıklayın. İptal etmek için Esc tuşuna basın.',
  'Connected to the Botream Agent': 'Botream Ajanına bağlı',
  'Use the capture button next to a selector in the Botream editor, then click the element on your page.':
    'Botream düzenleyicisinde bir seçicinin yanındaki yakalama düğmesini kullanın, ardından sayfanızdaki elemente tıklayın.',
  'Botream Agent not running': 'Botream Ajanı çalışmıyor',
  'Start the Botream Agent on this computer (tray icon). The extension connects to it automatically.':
    'Bu bilgisayarda Botream Ajanını başlatın (sistem tepsisi simgesi). Uzantı ona otomatik olarak bağlanır.',
  'Try again': 'Yeniden dene',
  'Connecting…': 'Bağlanıyor…',
  'Pair again': 'Yeniden eşleştir',
  'Not the Botream Agent this browser is paired with': 'Bu tarayıcının eşleştiği Botream Ajanı değil',
  'The program answering on this computer could not prove it is your Botream Agent, so nothing is sent to it. If the agent was reinstalled or you signed in to another Windows account, pair again.':
    'Bu bilgisayarda yanıt veren program sizin Botream Ajanınız olduğunu kanıtlayamadı, bu yüzden ona hiçbir şey gönderilmiyor. Ajan yeniden kurulduysa ya da başka bir Windows hesabıyla oturum açtıysanız yeniden eşleştirin.',
  // Picker and recorder in the page
  'Botream: click an element to capture it': 'Botream: yakalamak için bir elemente tıklayın',
  'Esc to cancel': 'İptal için Esc',
  'Cancel the capture?': 'Yakalama iptal edilsin mi?',
  'Nothing has been captured yet. Are you sure you want to cancel the capture?': 'Henüz hiçbir şey yakalanmadı. Yakalamayı iptal etmek istediğinizden emin misiniz?',
  'Keep capturing': 'Yakalamaya devam et',
  'Cancel capture': 'Yakalamayı iptal et',
  Recording: 'Kaydediliyor',
  Stop: 'Durdur',
  '· 1 step': '· 1 adım',
  '· {count} steps': '· {count} adım',
  'Pressed {keys}': '{keys} tuşlandı',
  'Double-clicked {name}': '{name} öğesine çift tıklandı',
  'Clicked {name}': '{name} öğesine tıklandı',
  'Right-clicked {name}': '{name} öğesine sağ tıklandı',
  'Chose “{text}”': '“{text}” seçildi',
  'Checked {name}': '{name} işaretlendi',
  'Unchecked {name}': '{name} işareti kaldırıldı',
  'Password typed into {name} (not recorded)': '{name} alanına parola yazıldı (kaydedilmedi)',
  'Typed “{text}” into {name}': '{name} alanına “{text}” yazıldı',
  'Pressed Enter in {name}': '{name} alanında Enter tuşlandı',
  'Scrolled up {amount}': '{amount} yukarı kaydırıldı',
  'Scrolled down {amount}': '{amount} aşağı kaydırıldı',
  'Scrolled up {amount} in {name}': '{name} içinde {amount} yukarı kaydırıldı',
  'Scrolled down {amount} in {name}': '{name} içinde {amount} aşağı kaydırıldı',
  // Toolbar button
  PICK: 'SEÇ',
  'Botream: recording (1 step)': 'Botream: kaydediliyor (1 adım)',
  'Botream: recording ({count} steps)': 'Botream: kaydediliyor ({count} adım)',
  'Botream Element Capture: connected to the agent': 'Botream Element Capture: ajana bağlı',
  'Botream Element Capture: agent not running': 'Botream Element Capture: ajan çalışmıyor',
  'Botream Element Capture: not the paired agent': 'Botream Element Capture: eşleşilen ajan değil',
};

export type TranslationValues = Readonly<Record<string, string | number | null | undefined>>;

/** `text` in `language`, with `{name}` placeholders replaced by `values`. */
export function translate(language: Language, text: string, values?: TranslationValues): string {
  const translated = language === 'tr' ? (TURKISH[text] ?? text) : text;
  if (!values) return translated;
  return translated.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name] ?? '') : match));
}

/** The keys of the Turkish dictionary (for tests). */
export const TRANSLATED_TEXTS: readonly string[] = Object.keys(TURKISH);

let current: Language | undefined;

/** The language the extension shows (read once). */
export function getLanguage(): Language {
  current ??= browserLanguage();
  return current;
}

/** `text` in the browser's language, with `{name}` placeholders replaced by `values`. */
export function t(text: string, values?: TranslationValues): string {
  return translate(getLanguage(), text, values);
}
