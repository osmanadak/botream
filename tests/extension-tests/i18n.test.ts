import { describe, expect, it } from 'vitest';
import { pickLanguage, translate, TRANSLATED_TEXTS } from '../../extension/src/shared/i18n';

describe('pickLanguage', () => {
  it('uses Turkish for any "tr" language tag', () => {
    expect(pickLanguage('tr')).toBe('tr');
    expect(pickLanguage('tr-TR')).toBe('tr');
    expect(pickLanguage('TR')).toBe('tr');
  });

  it('uses English for every other language', () => {
    expect(pickLanguage('en-US')).toBe('en');
    expect(pickLanguage('de')).toBe('en');
  });

  it('falls back to the next tag when the browser UI language is missing (no chrome.i18n)', () => {
    expect(pickLanguage(undefined, 'tr-TR')).toBe('tr');
    expect(pickLanguage('', 'tr')).toBe('tr');
    expect(pickLanguage('en', 'tr')).toBe('en');
    expect(pickLanguage(undefined, undefined)).toBe('en');
  });
});

describe('translate', () => {
  it('returns the English key in English, with placeholders filled', () => {
    expect(translate('en', 'Stop')).toBe('Stop');
    expect(translate('en', 'Clicked {name}', { name: '“Save”' })).toBe('Clicked “Save”');
  });

  it('translates to Turkish and keeps unknown texts in English', () => {
    expect(translate('tr', 'Stop')).toBe('Durdur');
    expect(translate('tr', '· {count} steps', { count: 3 })).toBe('· 3 adım');
    expect(translate('tr', 'Not in the dictionary')).toBe('Not in the dictionary');
  });

  it('keeps the same placeholders in every Turkish text', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const text of TRANSLATED_TEXTS) {
      expect(placeholders(translate('tr', text)), text).toEqual(placeholders(text));
    }
  });
});
