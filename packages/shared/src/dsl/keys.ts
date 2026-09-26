/**
 * Key sequence syntax for `sendkeys --keys:"..."`:
 * - Plain text is typed as-is (variables are interpolated by the agent before sending).
 * - Special keys go in square brackets: [ENTER], [TAB], [F2], [UP].
 * - Combinations join modifiers with +: [CTRL+C], [ALT+F4], [CTRL+SHIFT+ESC].
 * - `[[` types a literal `[`.
 * Key names are case-insensitive. The .NET agent implements the same rules.
 */
import { suggest } from './diagnostics.js';

export const MODIFIER_KEYS = ['CTRL', 'ALT', 'SHIFT', 'WIN'] as const;

const FUNCTION_KEYS = Array.from({ length: 24 }, (_, index) => `F${index + 1}`);

/** Named keys, with aliases mapped to their canonical name. */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  ENTER: 'ENTER',
  RETURN: 'ENTER',
  TAB: 'TAB',
  ESC: 'ESC',
  ESCAPE: 'ESC',
  SPACE: 'SPACE',
  BACKSPACE: 'BACKSPACE',
  BKSP: 'BACKSPACE',
  DELETE: 'DELETE',
  DEL: 'DELETE',
  INSERT: 'INSERT',
  INS: 'INSERT',
  HOME: 'HOME',
  END: 'END',
  PAGEUP: 'PAGEUP',
  PGUP: 'PAGEUP',
  PAGEDOWN: 'PAGEDOWN',
  PGDN: 'PAGEDOWN',
  UP: 'UP',
  DOWN: 'DOWN',
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
  CAPSLOCK: 'CAPSLOCK',
  NUMLOCK: 'NUMLOCK',
  SCROLLLOCK: 'SCROLLLOCK',
  PRINTSCREEN: 'PRINTSCREEN',
  PRTSC: 'PRINTSCREEN',
  PAUSE: 'PAUSE',
  APPS: 'APPS',
  MENU: 'APPS',
  CTRL: 'CTRL',
  CONTROL: 'CTRL',
  ALT: 'ALT',
  SHIFT: 'SHIFT',
  WIN: 'WIN',
  WINDOWS: 'WIN',
  ...Object.fromEntries(FUNCTION_KEYS.map((key) => [key, key])),
};

/** Keys offered by editors (canonical names only). */
export const SPECIAL_KEYS: readonly string[] = [...new Set(Object.values(KEY_ALIASES))];

export type KeyToken =
  | { type: 'text'; text: string }
  | { type: 'key'; key: string; modifiers: string[] };

export interface KeySequenceResult {
  tokens: KeyToken[];
  errors: string[];
}

/** Resolves a key name to its canonical form; single letters/digits are allowed (e.g. CTRL+C). */
function resolveKey(name: string): string | null {
  if (KEY_ALIASES[name]) return KEY_ALIASES[name]!;
  return /^[A-Z0-9]$/.test(name) ? name : null;
}

function parseBracket(content: string): { token?: KeyToken; error?: string } {
  const parts = content.toUpperCase().split('+').map((part) => part.trim());
  if (parts.some((part) => part === '')) return { error: `Invalid key combination [${content}]` };

  const keyName = parts.at(-1)!;
  const modifierNames = parts.slice(0, -1);
  for (const modifier of modifierNames) {
    const canonical = KEY_ALIASES[modifier];
    if (!canonical || !(MODIFIER_KEYS as readonly string[]).includes(canonical)) {
      return { error: `'${modifier}' is not a modifier in [${content}]. Use CTRL, ALT, SHIFT or WIN.` };
    }
  }
  const key = resolveKey(keyName);
  if (!key) {
    const hint = suggest(keyName, Object.keys(KEY_ALIASES));
    return { error: `Unknown key [${content}].${hint ? ` Did you mean [${KEY_ALIASES[hint]}]?` : ''}` };
  }
  return { token: { type: 'key', key, modifiers: [...new Set(modifierNames.map((name) => KEY_ALIASES[name]!))] } };
}

/** Splits a key sequence into text and key tokens, collecting syntax errors. */
export function parseKeySequence(input: string): KeySequenceResult {
  const tokens: KeyToken[] = [];
  const errors: string[] = [];
  let text = '';
  const flushText = () => {
    if (text) tokens.push({ type: 'text', text });
    text = '';
  };

  for (let index = 0; index < input.length; index++) {
    const char = input[index]!;
    if (char !== '[') {
      text += char;
      continue;
    }
    if (input[index + 1] === '[') {
      text += '[';
      index++;
      continue;
    }
    const close = input.indexOf(']', index + 1);
    if (close === -1) {
      errors.push(`Missing ']' after '${input.slice(index, index + 12)}'. Use [[ to type a literal [.`);
      text += input.slice(index);
      break;
    }
    const result = parseBracket(input.slice(index + 1, close));
    if (result.error) errors.push(result.error);
    else if (result.token) {
      flushText();
      tokens.push(result.token);
    }
    index = close;
  }
  flushText();
  return { tokens, errors };
}
