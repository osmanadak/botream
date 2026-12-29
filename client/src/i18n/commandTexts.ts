import reference from '../../../website/docs-src/tr/reference.json';
import { getLanguage } from './index';

/**
 * Turkish texts of the command reference: command, action and parameter descriptions from
 * @botream/shared. The documentation site translates the same texts with the same file
 * (scripts/build-docs-site.mjs keeps it complete), so the editor's help (?) and the site agree.
 * Command names, parameters, examples and DSL code stay as they are.
 */
const turkish: Readonly<Record<string, string>> = reference;

/** A command reference text in the app's language (English when it has no translation). */
export function commandText(text: string): string;
export function commandText(text: string | undefined): string | undefined;
export function commandText(text: string | undefined): string | undefined {
  if (text === undefined || getLanguage() === 'en') return text;
  return turkish[text] || text;
}
