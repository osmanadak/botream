import { describe, expect, it } from 'vitest';
import {
  acceptsErrorOption,
  canRunFrom,
  collectVariables,
  continuesOnError,
  errorHandlingNeedingNewAgent,
  findErrorHandler,
  parseDsl,
  renameVariable,
  runFrom,
  serializeDsl,
  summarizeCommand,
  validateCommands,
  withCanonicalLineNumbers,
  withoutSteps,
  withVariableCommands,
} from '@botream/shared';
import { analyze, codes, parse, sequentialIds, shape } from './helpers.js';

const TASK = [
  'browser --action:open --url:https://portal.example.com --output:portal',
  'log --message:Working',
  'onerror --error:err --then:complete',
  '    log --message:"Failed at line $err.CommandLine$: $err.Message$" --level:error',
  '    browser --action:close --browser:$portal$ --onerror:continue',
  'endonerror',
].join('\n');

describe('onerror (task error handler)', () => {
  it('parses as a block and serializes back to the same text', () => {
    const commands = parse(TASK);
    expect(commands[2]).toMatchObject({ type: 'onerror', params: { error: 'err', then: 'complete' } });
    expect(commands[2]!.body).toHaveLength(2);
    expect(serializeDsl(commands)).toBe(TASK);
    expect(shape(parse(serializeDsl(commands)))).toEqual(shape(commands));
  });

  it('validates without problems at the end of the task', () => {
    expect(analyze(TASK)).toEqual([]);
  });

  it('reports a missing endonerror', () => {
    expect(codes(parseDsl('onerror\n    log --message:x').diagnostics)).toContain('unclosed-block');
  });

  it('allows one handler only, on the main level', () => {
    const twice = analyze('onerror\nendonerror\nonerror --error:other\nendonerror');
    expect(codes(twice)).toEqual(['duplicate-onerror']);
    expect(twice[0]!.line).toBe(3);

    const nested = analyze('step --description:Main\n    onerror\n    endonerror\nendstep');
    expect(codes(nested)).toEqual(['onerror-position']);

    const inside = analyze('try\n    onerror\n    endonerror\ncatch\nendtry');
    expect(codes(inside)).toEqual(['onerror-position']);
  });

  it('ignores a disabled second handler', () => {
    expect(analyze('onerror\nendonerror\nonerror --disabled:true\nendonerror')).toEqual([]);
  });

  it('checks --then and --error', () => {
    expect(codes(analyze('onerror --then:ignore\nendonerror'))).toEqual(['invalid-value']);
    expect(codes(analyze('onerror --error:$err$\nendonerror'))).toEqual(['invalid-value']);
  });

  it('lets a bare throw pass the error on inside the handler', () => {
    expect(analyze('onerror\n    log --message:$error.Message$\n    throw\nendonerror')).toEqual([]);
  });

  it('declares the error variable, named or the default error', () => {
    const named = collectVariables(parse(TASK)).find((variable) => variable.name === 'err');
    expect(named).toMatchObject({ type: 'record', source: 'task error handler' });
    expect(named!.fields).toEqual(['Message', 'Type', 'CommandLine', 'CommandType', 'Timestamp']);
    expect(collectVariables(parse('onerror\nendonerror')).some((variable) => variable.name === 'error' && variable.type === 'record')).toBe(true);
  });

  it('is renamed with its variable, the default one included', () => {
    const renamed = renameVariable(parse(TASK), 'err', 'failure');
    expect(serializeDsl(renamed)).toContain('onerror --error:failure --then:complete');
    expect(serializeDsl(renamed)).toContain('$failure.Message$');
    expect(serializeDsl(renameVariable(parse('onerror\n    log --message:$error.Message$\nendonerror'), 'error', 'problem'))).toBe(
      'onerror --error:problem\n    log --message:$problem.Message$\nendonerror',
    );
  });

  it('summarizes what it does', () => {
    const [, , handler] = parse(TASK);
    expect(summarizeCommand(handler!)).toBe('When the task fails \u00b7 error in $err$ \u00b7 then end as completed');
    expect(summarizeCommand(parse('onerror\nendonerror')[0]!)).toBe('When the task fails \u00b7 error in $error$');
  });

  it('is found on the main level, enabled only', () => {
    expect(findErrorHandler(parse(TASK))?.params.error).toBe('err');
    expect(findErrorHandler(parse('onerror --disabled:true\nendonerror'))).toBeUndefined();
  });

  it('is kept when running from a later command, and is no starting point itself', () => {
    const commands = parse(['onerror', '    log --message:handled', 'endonerror', 'log --message:a', 'log --message:b'].join('\n'));
    const from = runFrom(commands, commands[2]!.id)!;
    expect(from[0]!.disabled).toBeUndefined();
    expect(from[1]!.disabled).toBe(true);
    expect(canRunFrom(commands, commands[0]!.id)).toBe(false);
  });
});

describe('--onerror:continue (per command)', () => {
  it('is accepted on simple commands, with --errorto declaring a record', () => {
    const source = 'file --action:delete --path:C:\\Temp\\old.txt --onerror:continue --errorto:problem\nlog --message:$problem.Message$';
    expect(analyze(source)).toEqual([]);
    const commands = parse(source);
    expect(continuesOnError(commands[0]!)).toBe(true);
    expect(collectVariables(commands).find((variable) => variable.name === 'problem')).toMatchObject({
      type: 'record',
      fields: ['Message', 'Type', 'CommandLine', 'CommandType', 'Timestamp'],
    });
    expect(serializeDsl(commands)).toBe(source);
  });

  it('accepts stop, the default, and checks the value', () => {
    expect(analyze('log --message:x --onerror:stop')).toEqual([]);
    expect(codes(analyze('log --message:x --onerror:ignore'))).toEqual(['invalid-value']);
  });

  it('is refused on blocks and on commands that cannot use it', () => {
    const block = analyze('loop --type:range --from:1 --to:2 --variable:i --onerror:continue\nendloop');
    expect(codes(block)).toEqual(['error-option-not-allowed']);
    expect(block[0]!.message).toContain('try block');
    expect(codes(analyze('throw --message:x --onerror:continue'))).toEqual(['error-option-not-allowed']);
    expect(acceptsErrorOption('comment')).toBe(false);
    expect(acceptsErrorOption('if')).toBe(false);
    expect(acceptsErrorOption('runtask')).toBe(true);
  });

  it('warns about --errorto without continue', () => {
    const diagnostics = analyze('log --message:x --errorto:problem');
    expect(codes(diagnostics)).toEqual(['errorto-without-continue']);
    expect(diagnostics[0]!.severity).toBe('warning');
  });

  it('checks --errorto as a variable name and renames it', () => {
    expect(codes(analyze('log --message:x --onerror:continue --errorto:$p$'))).toEqual(['invalid-value']);
    const renamed = renameVariable(parse('log --message:x --onerror:continue --errorto:p'), 'p', 'q');
    expect(renamed[0]!.params.errorto).toBe('q');
  });

  it('is not a runtask input', () => {
    expect(analyze('runtask --name:Other --invoice:1 --onerror:continue --errorto:err')).toEqual([]);
  });
});

describe('errorHandlingNeedingNewAgent', () => {
  it('names the first use, as the server sends the task', () => {
    const dispatched = (source: string) => withVariableCommands(withoutSteps(withCanonicalLineNumbers(parseDsl(source, { createId: sequentialIds() }).commands)));
    expect(errorHandlingNeedingNewAgent(dispatched('log --message:a\n' + TASK))).toBe('the task error handler (onerror) on line 4');
    expect(errorHandlingNeedingNewAgent(dispatched('step --description:x\n    string --action:trim --name:s --onerror:continue\nendstep'))).toBe(
      '--onerror:continue on line 2',
    );
    expect(errorHandlingNeedingNewAgent(dispatched('log --message:a --onerror:stop'))).toBeNull();
    expect(errorHandlingNeedingNewAgent(dispatched('onerror --disabled:true\nendonerror'))).toBeNull();
  });
});

describe('validateCommands on a tree from the blocks editor', () => {
  it('reports a handler dropped into a loop', () => {
    const commands = parse('loop --type:range --from:1 --to:2 --variable:i\nendloop');
    commands[0]!.body!.push({ id: 'h', type: 'onerror', params: {}, body: [] });
    expect(codes(validateCommands(commands))).toEqual(['onerror-position']);
  });
});
