import { describe, expect, it } from 'vitest';
import {
  addClause,
  countCommands,
  createCommand,
  duplicateCommand,
  findNode,
  insertCommand,
  isWithin,
  moveCommand,
  removeClause,
  canRemoveClause,
  removeCommand,
  serializeDsl,
  summarizeCommand,
  updateParams,
  validateCommands,
  type Command,
} from '@botream/shared';
import { parse, sequentialIds } from './helpers.js';

const SOURCE = [
  'log --message:first',
  'if --condition:$x$',
  '    log --message:inside',
  'else',
  '    log --message:elseBody',
  'endif',
  'log --message:last',
].join('\n');

// ids: n1 log first, n2 if, n3 log inside, n4 else, n5 log elseBody, n6 log last
const tree = (): Command[] => parse(SOURCE);
const messages = (commands: Command[]) => serializeDsl(commands).split('\n');

describe('findNode', () => {
  it('finds commands and clauses with their container', () => {
    const commands = tree();
    expect(findNode(commands, 'n3')).toMatchObject({ container: 'n2', index: 0, depth: 1, isClause: false });
    expect(findNode(commands, 'n4')).toMatchObject({ container: 'n2', index: 0, depth: 0, isClause: true });
    expect(findNode(commands, 'n5')).toMatchObject({ container: 'n4', index: 0, depth: 1 });
    expect(findNode(commands, 'missing')).toBeNull();
  });

  it('isWithin detects nesting', () => {
    const commands = tree();
    expect(isWithin(commands, 'n2', 'n5')).toBe(true);
    expect(isWithin(commands, 'n2', 'n2')).toBe(true);
    expect(isWithin(commands, 'n2', 'n6')).toBe(false);
  });
});

describe('insert / remove / move', () => {
  it('inserts into root, block bodies and clause bodies without mutating the input', () => {
    const original = tree();
    const create = sequentialIds();
    let commands = insertCommand(original, { id: 'a', type: 'break', params: {} }, { container: 'n4', index: 1 });
    commands = insertCommand(commands, { id: 'b', type: 'continue', params: {} }, { container: null, index: 0 });
    expect(messages(commands)).toEqual([
      'continue',
      'log --message:first',
      'if --condition:$x$',
      '    log --message:inside',
      'else',
      '    log --message:elseBody',
      '    break',
      'endif',
      'log --message:last',
    ]);
    expect(countCommands(original)).toBe(5);
    expect(create).toBeTypeOf('function');
  });

  it('removes a block together with its subtree', () => {
    expect(messages(removeCommand(tree(), 'n2'))).toEqual(['log --message:first', 'log --message:last']);
  });

  it('moves a command into a block', () => {
    expect(messages(moveCommand(tree(), 'n6', { container: 'n2', index: 0 }))).toEqual([
      'log --message:first',
      'if --condition:$x$',
      '    log --message:last',
      '    log --message:inside',
      'else',
      '    log --message:elseBody',
      'endif',
    ]);
  });

  it('moves down within the same list using pre-move indexes', () => {
    // Put "first" after "last": target index 3 in root (after n6) before removal.
    expect(messages(moveCommand(tree(), 'n1', { container: null, index: 3 })).at(-1)).toBe('log --message:first');
  });

  it('refuses to move a block into itself', () => {
    const commands = tree();
    expect(moveCommand(commands, 'n2', { container: 'n4', index: 0 })).toEqual(commands);
  });
});

describe('editing helpers', () => {
  it('updates params of commands and clauses', () => {
    const commands = updateParams(tree(), 'n2', { condition: '$y$>1' });
    expect(findNode(commands, 'n2')?.node.params).toEqual({ condition: '$y$>1' });
  });

  it('duplicates a subtree with fresh ids right after the original', () => {
    const { commands, newId } = duplicateCommand(tree(), 'n2', () => `copy-${Math.random()}`);
    expect(newId).toMatch(/^copy-/);
    expect(countCommands(commands)).toBe(8);
    expect(findNode(commands, newId!)?.index).toBe(2);
  });

  it('creates commands with defaults that describe a valid shape', () => {
    const create = sequentialIds();
    expect(createCommand('browser', create)).toEqual({ id: 'n1', type: 'browser', params: { action: 'open' } });
    expect(createCommand('try', create)).toEqual({
      id: 'n2',
      type: 'try',
      params: {},
      body: [],
      branches: [{ id: 'n3', type: 'catch', params: {}, body: [] }],
    });
    expect(createCommand('if', create)).toMatchObject({ body: [], branches: [] });
    // try is structurally valid right away
    expect(validateCommands([createCommand('try', create)])).toEqual([]);
  });

  it('adds clauses in canonical order and never duplicates else', () => {
    const create = sequentialIds();
    let commands = parse('if --condition:$a$\nelse\nendif');
    const withElseIf = addClause(commands, 'n1', 'elseif', () => `x${create()}`);
    commands = withElseIf.commands;
    expect((findNode(commands, 'n1')?.node as Command).branches?.map((clause) => clause.type)).toEqual(['elseif', 'else']);
    expect(addClause(commands, 'n1', 'else', create).newId).toBeNull();
    expect(addClause(commands, 'n1', 'catch', create).newId).toBeNull();
  });

  it('removes optional clauses but keeps catch', () => {
    const commands = parse('if --condition:$a$\nelse\nendif\ntry\ncatch\nendtry');
    expect((findNode(removeClause(commands, 'n2'), 'n1')?.node as Command).branches).toEqual([]);
    expect((findNode(removeClause(commands, 'n4'), 'n3')?.node as Command).branches).toHaveLength(1);
  });

  it('lets a try drop catch or finally, but never both', () => {
    const commands = parse('try\ncatch\nfinally\nendtry');
    expect(canRemoveClause(commands, 'n2')).toBe(true);
    const withoutCatch = removeClause(commands, 'n2');
    expect((findNode(withoutCatch, 'n1')?.node as Command).branches?.map((clause) => clause.type)).toEqual(['finally']);
    expect(canRemoveClause(withoutCatch, 'n3')).toBe(false);
    expect(removeClause(withoutCatch, 'n3')).toEqual(withoutCatch);
  });
});

describe('summarizeCommand', () => {
  it.each([
    ['log --message:"Processing started" --level:warning', 'Processing started · warning'],
    ['set --name:counter --type:number --value:0', 'counter (number) = 0'],
    ['loop --type:range --from:1 --to:10 --variable:i\nendloop', 'i from 1 to 10'],
    ['loop --type:list --list:$items$ --variable:item\nendloop', 'item in $items$'],
    ['browser --action:open --url:"https://example.com" --output:session', 'Open · https://example.com → session'],
    ['capture --action:click --dompath://button', 'Click · //button'],
    ['delay --milliseconds:500', '500 ms'],
  ])('%s → %s', (source, expected) => {
    expect(summarizeCommand(parse(source)[0]!)).toBe(expected);
  });

  it('truncates long values to one line', () => {
    const summary = summarizeCommand({ id: 'a', type: 'comment', params: { text: `${'x'.repeat(100)}\nmore` } });
    expect(summary.length).toBe(80);
    expect(summary.endsWith('…')).toBe(true);
  });
});
