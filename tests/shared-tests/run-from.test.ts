import { describe, expect, it } from 'vitest';
import { canRunFrom, parseDsl, runFrom, withoutDisabled, withoutSteps, type Command } from '@botream/shared';

let next = 0;
const parse = (source: string): Command[] => parseDsl(source, { createId: () => `n${++next}` }).commands;

const SOURCE = [
  'input --name:customer --type:string',
  'set --name:total --type:number --value:0',
  'log --message:start',
  'step --description:"Log in"',
  '    set --name:total --value:5',
  '    log --message:"in step"',
  'endstep',
  'if --condition:"$total$ > 0"',
  '    log --message:inside',
  'endif',
  'log --message:end',
].join('\n');

/** What the agent gets: the messages it logs and the variables it declares. */
function plan(commands: readonly Command[]): string[] {
  return withoutSteps(withoutDisabled(commands)).map((command) => `${command.type}:${command.params.message ?? command.params.name ?? command.params.condition}`);
}

describe('run from here', () => {
  next = 0;
  const commands = parse(SOURCE);
  const byText = (text: string): Command => {
    const find = (list: readonly Command[]): Command | undefined =>
      list.flatMap((command) => [command, ...(command.body ? [find(command.body)].filter(Boolean) as Command[] : [])]).find(
        (command) => Object.values(command.params).includes(text),
      );
    return find(commands)!;
  };

  it('starts only at main-level commands and steps', () => {
    expect(canRunFrom(commands, byText('end').id)).toBe(true);
    expect(canRunFrom(commands, byText('Log in').id)).toBe(true);
    expect(canRunFrom(commands, byText('in step').id)).toBe(true);
    expect(canRunFrom(commands, byText('inside').id)).toBe(false);
    expect(runFrom(commands, byText('inside').id)).toBeNull();
  });

  it('skips what comes before, except declarations', () => {
    expect(plan(runFrom(commands, byText('end').id)!)).toEqual(['input:customer', 'set:total', 'log:end']);
    // A step starts at its first command; the plain re-assignment before it is skipped.
    expect(plan(runFrom(commands, byText('Log in').id)!)).toEqual([
      'input:customer',
      'set:total',
      'set:total',
      'log:in step',
      'if:$total$ > 0',
      'log:end',
    ]);
    expect(plan(runFrom(commands, byText('in step').id)!)).toEqual(['input:customer', 'set:total', 'log:in step', 'if:$total$ > 0', 'log:end']);
  });

  it('does not change the task itself', () => {
    runFrom(commands, byText('end').id);
    expect(commands.some((command) => command.disabled)).toBe(false);
  });
});
