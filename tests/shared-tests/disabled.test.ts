import { describe, expect, it } from 'vitest';
import { commandSchema, parseDsl, serializeDsl, validateCommands, withCanonicalLineNumbers, withoutDisabled } from '@botream/shared';

const SOURCE = [
  'log --message:one',
  'log --message:off --disabled:true',
  'loop --type:range --from:1 --to:2 --variable:i --disabled:true',
  '    log --message:"in loop"',
  'endloop',
  'if --condition:"$x$ > 1"',
  '    delay --seconds:1 --disabled:true',
  'endif',
].join('\n');

describe('disabled commands', () => {
  it('reads --disabled:true into the command, not its params, and writes it back', () => {
    const { commands, diagnostics } = parseDsl(SOURCE);
    expect(diagnostics).toEqual([]);
    expect(commands[1]).toMatchObject({ type: 'log', params: { message: 'off' }, disabled: true });
    expect(commands[1]!.params).not.toHaveProperty('disabled');
    expect(commands[0]!.disabled).toBeUndefined();
    expect(serializeDsl(commands)).toBe(SOURCE);
    expect(commandSchema.safeParse(commands[2]).success).toBe(true);
  });

  it('does not validate what is disabled', () => {
    const { commands } = parseDsl(['log --disabled:true', 'loop --disabled:true', '    delay', 'endloop', 'delay'].join('\n'));
    const problems = validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error');
    // Only the enabled `delay` (no seconds/milliseconds) is reported.
    expect(problems.map((diagnostic) => diagnostic.commandId)).toEqual([commands[2]!.id]);
  });

  it('leaves disabled commands out of what runs, keeping the text line numbers', () => {
    const runnable = withoutDisabled(withCanonicalLineNumbers(parseDsl(SOURCE).commands));
    expect(runnable.map((command) => [command.type, command.line])).toEqual([
      ['log', 1],
      ['if', 6],
    ]);
    expect(runnable[1]!.body).toEqual([]);
  });
});
