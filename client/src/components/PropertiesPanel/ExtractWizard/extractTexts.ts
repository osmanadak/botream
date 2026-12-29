import { nextButtonSelector, type CapturedWebElement } from '@botream/shared';
import { t } from '@/i18n';

/** The usual things a column reads; any attribute name works as well. */
export const READ_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'text', label: t('Text') },
  { value: 'href', label: t('Link address (href)') },
  { value: 'src', label: t('Image address (src)') },
  { value: 'value', label: t('Field value') },
  { value: 'html', label: t('HTML') },
];

/** What a column reads, in words. */
export function readLabel(read: string): string {
  return READ_OPTIONS.find((option) => option.value === read.toLowerCase())?.label ?? t('Attribute {name}', { name: read });
}

/** The selector for a clicked Next button (see nextButtonSelector). */
export const nextSelectorOf = (element: CapturedWebElement): string => nextButtonSelector(element);
