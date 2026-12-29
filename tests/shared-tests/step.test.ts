import { describe, expect, it } from 'vitest';
import { parseDsl, serializeDsl, summarizeCommand, validateCommands, withCanonicalLineNumbers, withoutSteps } from '@botream/shared';

const SOURCE = [
  'step --description:"Log in"',
  '    log --message:one',
  '    step',
  '        log --message:two',
  '    endstep',
  'endstep',
  'loop --type:range --from:1 --to:3 --variable:i',
  '    step --description:Check',
  '        if --condition:$i$=2',
  '            break',
  '        endif',
  '    endstep',
  'endloop',
].join('\n');

describe('step', () => {
  it('parses, validates and serializes as a block with an optional description', () => {
    const { commands, diagnostics } = parseDsl(SOURCE);
    expect(diagnostics).toEqual([]);
    expect(validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
    expect(commands[0]).toMatchObject({ type: 'step', params: { description: 'Log in' } });
    expect(commands[0]!.body?.map((command) => command.type)).toEqual(['log', 'step']);
    expect(summarizeCommand(commands[0]!)).toBe('Log in');
    expect(serializeDsl(commands)).toBe(SOURCE);
  });

  it('reports an unclosed step', () => {
    const { diagnostics } = parseDsl('step\n    log --message:x');
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toContain("'step' block is not closed (missing 'endstep')");
  });

  it('flattens steps for execution, keeping the text line numbers', () => {
    const flat = withoutSteps(withCanonicalLineNumbers(parseDsl(SOURCE).commands));
    expect(flat.map((command) => [command.type, command.line])).toEqual([
      ['log', 2],
      ['log', 4],
      ['loop', 7],
    ]);
    expect(flat[2]!.body?.map((command) => [command.type, command.line])).toEqual([['if', 9]]);
  });
});
