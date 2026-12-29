import { describe, expect, it } from 'vitest';
import { parseKeySequence } from '@botream/shared';
import { analyze, codes } from './helpers.js';

describe('parseKeySequence', () => {
  it('splits text and special keys', () => {
    expect(parseKeySequence('Hello World[ENTER]')).toEqual({
      tokens: [
        { type: 'text', text: 'Hello World' },
        { type: 'key', key: 'ENTER', modifiers: [] },
      ],
      errors: [],
    });
  });

  it('parses modifier combinations case-insensitively and normalizes aliases', () => {
    const { tokens, errors } = parseKeySequence('[ctrl+a][Control+Shift+Esc][alt+f4][Return]');
    expect(errors).toEqual([]);
    expect(tokens).toEqual([
      { type: 'key', key: 'A', modifiers: ['CTRL'] },
      { type: 'key', key: 'ESC', modifiers: ['CTRL', 'SHIFT'] },
      { type: 'key', key: 'F4', modifiers: ['ALT'] },
      { type: 'key', key: 'ENTER', modifiers: [] },
    ]);
  });

  it('types a literal [ with [[ and leaves ] alone', () => {
    expect(parseKeySequence('a[[b]c')).toEqual({ tokens: [{ type: 'text', text: 'a[b]c' }], errors: [] });
  });

  it('keeps variables as text (the agent interpolates them)', () => {
    expect(parseKeySequence('$name$[TAB]').tokens[0]).toEqual({ type: 'text', text: '$name$' });
  });

  it.each([
    ['[ENTR]', "Unknown key [ENTR]. Did you mean [ENTER]?"],
    ['[F25]', 'Unknown key [F25]'],
    ['[CTRL+]', 'Invalid key combination [CTRL+]'],
    ['[TAB+A]', "'TAB' is not a modifier"],
    ['abc[ENTER', "Missing ']'"],
  ])('%s → error', (input, message) => {
    expect(parseKeySequence(input).errors[0]).toContain(message);
  });
});

describe('sendkeys command', () => {
  it('validates the key sequence and requires a window variable', () => {
    expect(analyze('sendkeys --window:$app$ --keys:"Hi[ENTER]"')).toEqual([]);
    expect(analyze('sendkeys --window:$app$ --keys:" "')).toEqual([]);
    const [diagnostic] = analyze('sendkeys --window:$app$ --keys:"[ENTR]"');
    expect(diagnostic?.message).toContain('Did you mean [ENTER]?');
    expect(codes(analyze('sendkeys --keys:x'))).toEqual(['missing-param']);
    expect(codes(analyze('sendkeys --window:app --keys:x'))).toEqual(['invalid-value']);
  });
});
