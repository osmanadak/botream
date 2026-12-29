import { describe, expect, it } from 'vitest';
import {
  addClause,
  canRemoveClause,
  collectVariables,
  createCommand,
  flowFeatureNeedingNewAgent,
  parseDsl,
  renameVariable,
  serializeDsl,
  summarizeCommand,
  validateCommands,
  withCanonicalLineNumbers,
  withSwitchAsIf,
  type Command,
} from '@botream/shared';

const SWITCH = [
  'switch --value:$status$ --ignorecase:true',
  'case --value:Approved',
  '    log --message:ok',
  'case --value:1',
  '    log --message:one',
  'default',
  '    log --message:other',
  'endswitch',
].join('\n');

const RETRY = [
  'retry --times:3 --interval:2 --until:"$status$ = done"',
  '    log --message:try',
  'endretry',
].join('\n');

const LOOPS = [
  'loop --type:list --list:$items$ --variable:item --index:i',
  '    log --message:"$i$ $item$"',
  'endloop',
  'loop --type:condition --condition:"$n$ < 3" --check:after',
  '    log --message:x',
  'endloop',
].join('\n');

let counter = 0;
const ids = () => `id-${counter++}`;
const errors = (commands: Command[]) => validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error');

describe('switch', () => {
  it('parses into cases and a default, validates and serializes back', () => {
    const { commands, diagnostics } = parseDsl(SWITCH);
    expect(diagnostics).toEqual([]);
    expect(errors(commands)).toEqual([]);
    const block = commands[0]!;
    expect(block).toMatchObject({ type: 'switch', params: { value: '$status$', ignorecase: 'true' }, body: [] });
    expect(block.branches?.map((clause) => [clause.type, clause.params.value])).toEqual([
      ['case', 'Approved'],
      ['case', '1'],
      ['default', undefined],
    ]);
    expect(serializeDsl(commands)).toBe(SWITCH);
    expect(summarizeCommand(block)).toBe('$status$ (ignore case)');
    expect(summarizeCommand(block.branches![0]!)).toBe('"Approved"');
  });

  it('needs a case, keeps default last and its commands in sections', () => {
    expect(errors(parseDsl('switch --value:$x$\ndefault\nendswitch').commands).map((diagnostic) => diagnostic.code)).toContain('missing-clause');
    expect(errors(parseDsl('switch --value:$x$\ndefault\ncase --value:a\nendswitch').commands).map((diagnostic) => diagnostic.code)).toContain('clause-order');
    const outside = errors(parseDsl('switch --value:$x$\n    log --message:lost\ncase --value:a\nendswitch').commands);
    expect(outside.map((diagnostic) => diagnostic.code)).toContain('outside-section');
    expect(errors(parseDsl('switch\ncase\nendswitch').commands).map((diagnostic) => diagnostic.message)).toEqual([
      'Missing required parameter --value',
      'Missing required parameter --value',
    ]);
    expect(parseDsl('case --value:a').diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['unexpected-clause']);
  });

  it('warns about a case value that an earlier case already has', () => {
    const warnings = validateCommands(parseDsl('switch --value:$n$\ncase --value:1\ncase --value:1.0\nendswitch').commands);
    expect(warnings.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([['duplicate-case', 'warning']]);
  });

  it('is created with one case; cases repeat, default once, the last case stays', () => {
    const block = createCommand('switch', ids);
    expect(block.branches?.map((clause) => clause.type)).toEqual(['case']);
    let tree = [block];
    tree = addClause(tree, block.id, 'default', ids).commands;
    tree = addClause(tree, block.id, 'case', ids).commands;
    expect(tree[0]!.branches?.map((clause) => clause.type)).toEqual(['case', 'case', 'default']);
    expect(addClause(tree, block.id, 'default', ids).newId).toBeNull();
    const [first, second, fallback] = tree[0]!.branches!;
    expect(canRemoveClause(tree, first!.id)).toBe(true);
    expect(canRemoveClause(tree, fallback!.id)).toBe(true);
    const oneCase = { ...tree[0]!, branches: [second!, fallback!] };
    expect(canRemoveClause([oneCase], second!.id)).toBe(false);
  });

  it('runs as if/elseif/else, keeping the ids and lines of the switch and its sections', () => {
    const tree = withCanonicalLineNumbers(parseDsl(SWITCH, { createId: ids }).commands);
    const block = tree[0]!;
    const [approved, one, fallback] = block.branches!;
    const [converted] = withSwitchAsIf(tree);
    expect(converted).toEqual({
      id: block.id,
      line: 1,
      type: 'if',
      params: { type: 'string', left: '$status$', operator: 'equals', right: 'Approved', ignorecase: 'true' },
      body: approved!.body,
      branches: [
        { id: one!.id, line: 4, type: 'elseif', params: { condition: '$status$ = 1' }, body: one!.body },
        { id: fallback!.id, line: 6, type: 'else', params: {}, body: fallback!.body },
      ],
    });
    // The converted tree is a valid if.
    expect(errors([converted!])).toEqual([]);
  });

  it('converts nested switches and text cases of a computed value', () => {
    const source = [
      'loop --type:range --from:1 --to:2 --variable:i',
      '    switch --value:"Item $i$"',
      '    case --value:"Item 1"',
      '        switch --value:$x$',
      '        case --value:a',
      '        endswitch',
      '    endswitch',
      'endloop',
    ].join('\n');
    const [loop] = withSwitchAsIf(parseDsl(source).commands);
    const outer = loop!.body![0]!;
    expect(outer).toMatchObject({ type: 'if', params: { type: 'string', left: 'Item $i$', operator: 'equals', right: 'Item 1' }, branches: [] });
    expect(outer.body![0]).toMatchObject({ type: 'if', params: { left: '$x$', right: 'a' } });
    expect(JSON.stringify(loop)).not.toContain('switch');
  });

  it('with only a default section runs it; with nothing runs nothing', () => {
    const [onlyDefault] = withSwitchAsIf(parseDsl('switch --value:$x$\ndefault\n    log --message:d\nendswitch').commands);
    expect(onlyDefault).toMatchObject({ type: 'if', params: { condition: 'true' }, branches: [] });
    expect(onlyDefault!.body?.map((command) => command.type)).toEqual(['log']);
    const [empty] = withSwitchAsIf(parseDsl('switch --value:$x$\nendswitch').commands);
    expect(empty).toMatchObject({ type: 'if', params: { condition: 'false' }, body: [], branches: [] });
  });
});

describe('retry', () => {
  it('parses, validates, summarizes and serializes back', () => {
    const { commands, diagnostics } = parseDsl(RETRY);
    expect(diagnostics).toEqual([]);
    expect(errors(commands)).toEqual([]);
    expect(commands[0]).toMatchObject({ type: 'retry', params: { times: '3', interval: '2', until: '$status$ = done' } });
    expect(summarizeCommand(commands[0]!)).toBe('up to 3 times, every 2 s, until $status$ = done');
    expect(serializeDsl(commands)).toBe(RETRY);
  });

  it('rejects a number of attempts below one and break outside a loop', () => {
    expect(errors(parseDsl('retry --times:0\nendretry').commands).map((diagnostic) => diagnostic.param)).toEqual(['times']);
    expect(errors(parseDsl('retry --times:2.5\nendretry').commands).map((diagnostic) => diagnostic.param)).toEqual(['times']);
    expect(errors(parseDsl('retry\n    break\nendretry').commands).map((diagnostic) => diagnostic.code)).toEqual(['outside-loop']);
    expect(errors(parseDsl('loop --type:range --from:1 --to:2 --variable:i\n    retry\n        break\n    endretry\nendloop').commands)).toEqual([]);
  });
});

describe('loop --index and --check', () => {
  it('parse, validate and declare the index as a number', () => {
    const { commands, diagnostics } = parseDsl(LOOPS);
    expect(diagnostics).toEqual([]);
    expect(errors(commands)).toEqual([]);
    expect(serializeDsl(commands)).toBe(LOOPS);
    expect(collectVariables(commands).find((variable) => variable.name === 'i')).toMatchObject({ type: 'number', source: 'loop index' });
    expect(summarizeCommand(commands[0]!)).toBe('item in $items$ · #i');
    expect(summarizeCommand(commands[1]!)).toBe('repeat, then while $n$ < 3');
  });

  it('rejects --index on a range loop and an unknown --check', () => {
    expect(errors(parseDsl('loop --type:range --from:1 --to:2 --variable:i --index:n\nendloop').commands).map((diagnostic) => diagnostic.code)).toEqual(['unknown-param']);
    expect(errors(parseDsl('loop --type:condition --condition:true --check:sometimes\nendloop').commands).map((diagnostic) => diagnostic.code)).toEqual(['invalid-value']);
  });

  it('renames the index variable', () => {
    const renamed = renameVariable(parseDsl(LOOPS).commands, 'i', 'position');
    expect(serializeDsl(renamed)).toContain('--index:position');
    expect(serializeDsl(renamed)).toContain('"$position$ $item$"');
  });
});

describe('features that need a newer agent', () => {
  it('names the first retry block or new loop param, ignoring disabled commands', () => {
    expect(flowFeatureNeedingNewAgent(withCanonicalLineNumbers(parseDsl('log --message:a\n' + RETRY).commands))).toBe('the retry block on line 2');
    expect(flowFeatureNeedingNewAgent(withCanonicalLineNumbers(parseDsl(LOOPS).commands))).toBe('loop --index on line 1');
    expect(flowFeatureNeedingNewAgent(parseDsl('loop --type:condition --condition:true --check:after\nendloop').commands)).toBe('loop --check:after on line 1');
    expect(flowFeatureNeedingNewAgent(parseDsl('loop --type:condition --condition:true --check:before\nendloop').commands)).toBeNull();
    expect(flowFeatureNeedingNewAgent(parseDsl(`retry --disabled:true\nendretry\n${SWITCH}`).commands)).toBeNull();
  });
});
