import { describe, expect, it } from 'vitest';
import { serializeDsl, serializeValue, withCanonicalLineNumbers, type Command } from '@botream/shared';
import { analyze, parse, readFixture, shape } from './helpers.js';

const CANONICAL = [
  'comment --text:"Canonical formatting sample"',
  'input --name:orderId --type:string --required:true',
  'set --name:path --type:string --value:C:\\Windows\\notepad.exe',
  'log --message:"He said `"hi`"`nNext line" --level:info',
  'if --condition:$status$="active"',
  '    loop --type:range --from:1 --to:10 --variable:i',
  '        if --condition:"$i$>5 and $i$<8"',
  '            continue',
  '        endif',
  '        log --message:"Index: $i$"',
  '    endloop',
  'elseif --condition:$status$="pending"',
  '    delay --seconds:5',
  'else',
  '    try',
  '        capture --action:click --dompath://button[@id=\'submit\']',
  '    catch',
  '        log --message:$error.Message$ --level:error',
  '    endtry',
  'endif',
  'run --program:cmd --arguments:"/c dir C:\\" --output:cmdOutput',
  'variable --action:regexreplace --name:s --pattern:[0-9] --replacement:"" --output:r',
].join('\n');

describe('serializeValue', () => {
  it.each([
    ['plain', 'plain'],
    ['$var.Prop$', '$var.Prop$'],
    ['C:\\Windows\\notepad.exe', 'C:\\Windows\\notepad.exe'],
    ['with space', '"with space"'],
    ['', '""'],
    [' ', '" "'],
    ['"starts with quote', '"`"starts with quote"'],
    ['line1\nline2', '"line1`nline2"'],
    ['tab\there', '"tab`there"'],
    ['has `tick` and space', '"has ``tick`` and space"'],
    ['$status$="active"', '$status$="active"'],
    ['C:\\ ends\\', '"C:\\ ends\\"'],
  ])('%j → %s', (value, expected) => {
    expect(serializeValue(value)).toBe(expected);
  });
});

describe('serializeDsl', () => {
  it('reproduces canonical text exactly', () => {
    expect(analyze(CANONICAL)).toEqual([]);
    expect(serializeDsl(parse(CANONICAL))).toBe(CANONICAL);
  });

  it('supports a custom indent', () => {
    const text = serializeDsl(parse('try\nbreak\ncatch\nendtry'), { indent: '\t' });
    expect(text).toBe('try\n\tbreak\ncatch\nendtry');
  });

  it('writes params from the JSON model in insertion order', () => {
    const commands: Command[] = [{ id: 'a', type: 'log', params: { level: 'warning', message: 'Disk almost full' } }];
    expect(serializeDsl(commands)).toBe('log --level:warning --message:"Disk almost full"');
  });

  it('round-trips arbitrary string values', () => {
    const tricky = ['a "b" c', '`', '``"', '\\"', 'x --y:z', '  padded  ', 'multi\r\nline', '$a$>5 and $b$<10'];
    for (const value of tricky) {
      const commands: Command[] = [{ id: 'a', type: 'log', params: { message: value } }];
      expect(parse(serializeDsl(commands))[0]?.params.message).toBe(value);
    }
  });
});

describe('value round trip (randomized)', () => {
  // Deterministic PRNG so failures are reproducible.
  function mulberry32(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('reads back every serialized value unchanged', () => {
    const random = mulberry32(20260926);
    const alphabet = ['a', 'Z', '1', '$', '"', '`', '\\', ' ', '\t', '\n', '\r', '-', ':', '=', '.', 'ş', 'n', 't'];
    for (let run = 0; run < 2000; run++) {
      const length = Math.floor(random() * 12);
      const value = Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
      const commands: Command[] = [{ id: 'a', type: 'log', params: { message: value, level: 'info' } }];
      const reparsed = parse(serializeDsl(commands))[0]?.params;
      expect(reparsed, JSON.stringify(value)).toEqual({ message: value, level: 'info' });
    }
  });
});

describe('architecture.md examples', () => {
  const source = readFixture('spec-examples.dsl');

  it('all parse and validate without diagnostics', () => {
    expect(analyze(source)).toEqual([]);
  });

  it('survive a serialize → parse round trip unchanged', () => {
    const commands = parse(source);
    expect(shape(parse(serializeDsl(commands)))).toEqual(shape(commands));
  });

  it('serialization is idempotent', () => {
    const once = serializeDsl(parse(source));
    expect(serializeDsl(parse(once))).toBe(once);
  });
});

describe('withCanonicalLineNumbers', () => {
  it('numbers nodes by their line in the canonical text without mutating the input', () => {
    const commands = parse('log --message:a\n\n\nif --condition:$x$\n  break\nelse\n  continue\nendif\nlog --message:b');
    const numbered = withCanonicalLineNumbers(commands);

    expect(numbered[0]?.line).toBe(1);
    expect(numbered[1]?.line).toBe(2);
    expect(numbered[1]?.body?.[0]?.line).toBe(3);
    expect(numbered[1]?.branches?.[0]?.line).toBe(4);
    expect(numbered[1]?.branches?.[0]?.body[0]?.line).toBe(5);
    expect(numbered[2]?.line).toBe(7); // line 6 is `endif`
    expect(commands[2]?.line).toBe(9); // original untouched
  });
});
