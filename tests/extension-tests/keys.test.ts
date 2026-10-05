import { describe, expect, it } from 'vitest';
import { editsField, keyText, type KeyPress } from '../../extension/src/content/keys';

const press = (key: string, code: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...modifiers,
});

describe('recorded keys', () => {
  it('writes keys as sendkeys text', () => {
    expect(keyText(press('a', 'KeyA'))).toBe('a');
    expect(keyText(press('ş', 'Semicolon'))).toBe('ş');
    expect(keyText(press('[', 'BracketLeft'))).toBe('[[');
    expect(keyText(press(' ', 'Space'))).toBe(' ');
    expect(keyText(press('Enter', 'Enter'))).toBe('[ENTER]');
    expect(keyText(press('Tab', 'Tab', { shiftKey: true }))).toBe('[SHIFT+TAB]');
    expect(keyText(press('ArrowDown', 'ArrowDown'))).toBe('[DOWN]');
    expect(keyText(press('F5', 'F5'))).toBe('[F5]');
    // Shortcuts use the physical key, whatever the layout types there.
    expect(keyText(press('s', 'KeyS', { ctrlKey: true }))).toBe('[CTRL+S]');
    expect(keyText(press('ı', 'KeyI', { ctrlKey: true, shiftKey: true }))).toBe('[CTRL+SHIFT+I]');
    expect(keyText(press('1', 'Digit1', { altKey: true }))).toBe('[ALT+1]');
    // AltGr types characters (Turkish Q: AltGr+Q is @).
    expect(keyText(press('@', 'KeyQ', { ctrlKey: true, altKey: true, altGraph: true }))).toBe('@');
    // Modifiers alone, and shortcuts that cannot be written down, give nothing.
    expect(keyText(press('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull();
    expect(keyText(press('+', 'Equal', { ctrlKey: true }))).toBeNull();
  });

  it('knows which keys only edit a field', () => {
    expect(editsField(press('a', 'KeyA'))).toBe(true);
    expect(editsField(press('Backspace', 'Backspace'))).toBe(true);
    expect(editsField(press('ArrowLeft', 'ArrowLeft', { shiftKey: true }))).toBe(true);
    expect(editsField(press('v', 'KeyV', { ctrlKey: true }))).toBe(true);
    expect(editsField(press('Tab', 'Tab'))).toBe(false);
    expect(editsField(press('Escape', 'Escape'))).toBe(false);
    expect(editsField(press('s', 'KeyS', { ctrlKey: true }))).toBe(false);
    expect(editsField(press('F2', 'F2'))).toBe(false);
  });
});
