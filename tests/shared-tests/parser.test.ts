import { describe, expect, it } from 'vitest';
import { parseDsl } from '@botream/shared';
import { codes, parse, sequentialIds, shape } from './helpers.js';

describe('parseDsl', () => {
  it('parses simple commands with params and line numbers', () => {
    const { commands, diagnostics } = parseDsl('comment --text:"Start"\n\nlog --message:hi', { createId: sequentialIds() });
    expect(diagnostics).toEqual([]);
    expect(commands).toEqual([
      { id: 'n1', type: 'comment', params: { text: 'Start' }, line: 1 },
      { id: 'n2', type: 'log', params: { message: 'hi' }, line: 3 },
    ]);
  });

  it('normalizes keyword case', () => {
    expect(parse('LOG --message:x')[0]?.type).toBe('log');
  });

  it('builds if / elseif / else trees', () => {
    const commands = parse(
      [
        'if --condition:$a$=1',
        '    log --message:one',
        'elseif --condition:$a$=2',
        '    log --message:two',
        'else',
        '    log --message:other',
        'endif',
      ].join('\n'),
    );
    expect(shape(commands)).toEqual([
      {
        type: 'if',
        params: { condition: '$a$=1' },
        body: [{ type: 'log', params: { message: 'one' } }],
        branches: [
          { type: 'elseif', params: { condition: '$a$=2' }, body: [{ type: 'log', params: { message: 'two' } }] },
          { type: 'else', params: {}, body: [{ type: 'log', params: { message: 'other' } }] },
        ],
      },
    ]);
  });

  it('builds nested loops and try/catch', () => {
    const commands = parse(
      [
        'loop --type:range --from:1 --to:3 --variable:i',
        '  try',
        '    loop --type:list --list:$items$ --variable:item',
        '      break',
        '    endloop',
        '  catch',
        '    log --message:$error.Message$',
        '  endtry',
        'endloop',
      ].join('\n'),
    );
    expect(shape(commands)).toEqual([
      {
        type: 'loop',
        params: { type: 'range', from: '1', to: '3', variable: 'i' },
        body: [
          {
            type: 'try',
            params: {},
            body: [
              {
                type: 'loop',
                params: { type: 'list', list: '$items$', variable: 'item' },
                body: [{ type: 'break', params: {} }],
              },
            ],
            branches: [{ type: 'catch', params: {}, body: [{ type: 'log', params: { message: '$error.Message$' } }] }],
          },
        ],
      },
    ]);
  });

  it('assigns unique ids and records source positions', () => {
    const { commands, sourceMap } = parseDsl('if --condition:$x$\n  log --message:a\nelse\nendif');
    const ids = [commands[0]!.id, commands[0]!.body![0]!.id, commands[0]!.branches![0]!.id];
    expect(new Set(ids).size).toBe(3);
    expect(sourceMap[commands[0]!.id]?.params.condition?.valueSpan).toEqual({ line: 1, column: 16, endColumn: 19 });
  });

  describe('block errors', () => {
    it.each([
      ['if --condition:$x$\nlog --message:a', ['unclosed-block']],
      ['endif', ['unexpected-end']],
      ['loop --type:condition --condition:$x$\nendif', ['unclosed-block', 'mismatched-end']],
      ['else', ['unexpected-clause']],
      ['loop --type:condition --condition:$x$\ncatch\nendloop', ['unexpected-clause']],
      ['if --condition:$x$\nendif --foo:1', ['unexpected-params']],
    ])('%j → %j', (source, expected) => {
      expect(codes(parseDsl(source).diagnostics)).toEqual(expected);
    });

    it('suggests the closest command for typos', () => {
      const { diagnostics } = parseDsl('lgo --message:x');
      expect(diagnostics[0]).toMatchObject({ code: 'unknown-command', line: 1, column: 1, endColumn: 4 });
      expect(diagnostics[0]?.message).toContain("Did you mean 'log'?");
    });

    it('keeps parsing after errors and returns the valid commands', () => {
      const { commands, diagnostics } = parseDsl('log --message:"broken\nlog --message:ok\nfoo');
      expect(codes(diagnostics)).toEqual(['unterminated-string', 'unknown-command']);
      expect(commands.map((command) => command.params.message)).toEqual([undefined, 'ok']);
    });
  });
});
