import { describe, expect, it } from 'vitest';
import { collectVariables, summarizeCommand, type Command } from '@botream/shared';
import { analyze, codes, parse } from './helpers.js';

const SOURCE = ['try', '    log --message:x', 'catch --errormessage:errMsg --errorline:errLine', '    log --message:$errMsg$', 'endtry'].join('\n');

describe('catch error variables', () => {
  it('accepts variables for the error message and line', () => {
    expect(analyze(SOURCE)).toEqual([]);
    expect(analyze('try\ncatch\nendtry')).toEqual([]);
  });

  it('requires plain variable names', () => {
    expect(codes(analyze('try\ncatch --errormessage:$msg$\nendtry'))).toEqual(['invalid-value']);
    expect(codes(analyze('try\ncatch --errorcode:x\nendtry'))).toEqual(['unknown-param']);
  });

  it('declares the variables with types', () => {
    const variables = collectVariables(parse(SOURCE));
    expect(variables.filter((variable) => variable.source === 'catch')).toEqual([
      { name: 'errMsg', type: 'string', source: 'catch', commandId: 'n3' },
      { name: 'errLine', type: 'number', source: 'catch', commandId: 'n3' },
    ]);
  });

  it('summarizes the catch clause', () => {
    const tryBlock = parse(SOURCE)[0] as Command;
    expect(summarizeCommand(tryBlock.branches![0]!)).toBe('message → $errMsg$, line → $errLine$');
  });
});
