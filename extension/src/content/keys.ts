/**
 * Keyboard events as `sendkeys` text (see dsl/keys.ts in @botream/shared): special keys and
 * shortcuts in brackets ([TAB], [CTRL+S], [SHIFT+TAB]), typed characters as they are, `[[` for a
 * literal `[`.
 */

/** The fields of a KeyboardEvent the recorder looks at (a plain object in tests). */
export interface KeyPress {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  /** AltGr is down (Turkish and other layouts type @, €, [ with it). */
  altGraph?: boolean;
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
  Enter: 'ENTER',
  Tab: 'TAB',
  Escape: 'ESC',
  Backspace: 'BACKSPACE',
  Delete: 'DELETE',
  Insert: 'INSERT',
  Home: 'HOME',
  End: 'END',
  PageUp: 'PAGEUP',
  PageDown: 'PAGEDOWN',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  ContextMenu: 'APPS',
  CapsLock: 'CAPSLOCK',
  NumLock: 'NUMLOCK',
  ScrollLock: 'SCROLLLOCK',
  PrintScreen: 'PRINTSCREEN',
  Pause: 'PAUSE',
};

const MODIFIER_ONLY = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'OS', 'Dead', 'Unidentified', 'Process']);

/** Keys that only edit the text of a field; the field's text is recorded instead. */
const EDITING_KEYS = new Set(['BACKSPACE', 'DELETE', 'INSERT', 'HOME', 'END', 'LEFT', 'RIGHT', 'UP', 'DOWN']);
/** Ctrl+letter shortcuts that only edit text (select all, copy, paste, cut, undo, redo). */
const EDITING_SHORTCUTS = new Set(['A', 'C', 'V', 'X', 'Z', 'Y']);

/** The bracket name of the key (ENTER, F5, A, 7), or null for characters that have none. */
function keyName(press: KeyPress): string | null {
  const named = NAMED_KEYS[press.key];
  if (named) return named;
  if (/^F([1-9]|1\d|2[0-4])$/.test(press.key)) return press.key;
  if (press.key === ' ') return 'SPACE';
  // Shortcuts use the physical key, so Ctrl+S is [CTRL+S] whatever the layout types there.
  const letter = /^Key([A-Z])$/.exec(press.code)?.[1];
  if (letter) return letter;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(press.code)?.[1];
  return digit ?? null;
}

/** A character typed as text: one character, no Ctrl/Alt/Win (AltGr counts as typing). */
export function typedCharacter(press: KeyPress): string | null {
  if (press.key.length !== 1) return null;
  if (press.altGraph) return press.key;
  return press.ctrlKey || press.altKey || press.metaKey ? null : press.key;
}

/**
 * What one key press adds to a `sendkeys` value: a character, `[KEY]` or `[MOD+KEY]`. Null for
 * modifier keys pressed alone and keys that cannot be written down.
 */
export function keyText(press: KeyPress): string | null {
  if (MODIFIER_ONLY.has(press.key)) return null;
  const character = typedCharacter(press);
  if (character !== null) return character === '[' ? '[[' : character;
  const name = keyName(press);
  if (!name) return null;
  const modifiers = [press.ctrlKey && 'CTRL', press.altKey && 'ALT', press.shiftKey && 'SHIFT', press.metaKey && 'WIN'].filter(Boolean);
  return `[${[...modifiers, name].join('+')}]`;
}

/**
 * True for presses that only edit the text of a form field (typing, deleting, moving the cursor,
 * select all / copy / paste / undo): the field's text is recorded when it changes instead.
 */
export function editsField(press: KeyPress): boolean {
  if (typedCharacter(press) !== null) return true;
  const name = keyName(press);
  if (!name) return false;
  if (EDITING_KEYS.has(name) && !press.altKey && !press.metaKey) return true;
  return press.ctrlKey && !press.altKey && !press.metaKey && EDITING_SHORTCUTS.has(name);
}
