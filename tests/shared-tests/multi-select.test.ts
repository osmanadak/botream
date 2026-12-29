import { describe, expect, it } from 'vitest';
import {
  cloneWithNewIds,
  insertCommands,
  moveCommands,
  removeCommands,
  serializeDsl,
  topLevelSelection,
  type Command,
} from '@botream/shared';
import { parse } from './helpers.js';

const SOURCE = [
  'log --message:a',
  'if --condition:$x$',
  '    log --message:b',
  '    log --message:c',
  'else',
  '    log --message:d',
  'endif',
  'log --message:e',
  'log --message:f',
].join('\n');
// ids: n1 a, n2 if, n3 b, n4 c, n5 else, n6 d, n7 e, n8 f
const tree = (): Command[] => parse(SOURCE);
const text = (commands: Command[]) => serializeDsl(commands).split('\n');

describe('topLevelSelection', () => {
  it('returns selected commands in document order and drops those nested in a selected block', () => {
    const selection = topLevelSelection(tree(), ['n8', 'n3', 'n2', 'n1']);
    expect(selection.map((command) => command.id)).toEqual(['n1', 'n2', 'n8']);
  });

  it('ignores clause ids and unknown ids', () => {
    expect(topLevelSelection(tree(), ['n5', 'nope'])).toEqual([]);
  });
});

describe('removeCommands', () => {
  it('removes several commands at different depths', () => {
    expect(text(removeCommands(tree(), ['n1', 'n4', 'n6']))).toEqual([
      'if --condition:$x$',
      '    log --message:b',
      'else',
      'endif',
      'log --message:e',
      'log --message:f',
    ]);
  });
});

describe('insertCommands', () => {
  it('inserts a group in order', () => {
    const items: Command[] = [
      { id: 'x', type: 'break', params: {} },
      { id: 'y', type: 'continue', params: {} },
    ];
    expect(text(insertCommands(tree(), items, { container: 'n5', index: 0 })).slice(4, 8)).toEqual([
      'else',
      '    break',
      '    continue',
      '    log --message:d',
    ]);
  });
});

describe('moveCommands', () => {
  it('moves a mixed selection into a block, keeping document order', () => {
    expect(text(moveCommands(tree(), ['n8', 'n1'], { container: 'n2', index: 1 }))).toEqual([
      'if --condition:$x$',
      '    log --message:b',
      '    log --message:a',
      '    log --message:f',
      '    log --message:c',
      'else',
      '    log --message:d',
      'endif',
      'log --message:e',
    ]);
  });

  it('adjusts the index when moving down within the same list', () => {
    // Move a and if after f (root index 4 before the move).
    expect(text(moveCommands(tree(), ['n1', 'n2'], { container: null, index: 4 })).slice(0, 3)).toEqual([
      'log --message:e',
      'log --message:f',
      'log --message:a',
    ]);
  });

  it('refuses to move a block into itself', () => {
    const commands = tree();
    expect(moveCommands(commands, ['n2', 'n7'], { container: 'n5', index: 0 })).toEqual(commands);
  });
});

describe('cloneWithNewIds', () => {
  it('gives the block and everything inside new ids', () => {
    let next = 0;
    const copy = cloneWithNewIds(tree()[1]!, () => `c${++next}`);
    expect(copy.id).toBe('c1');
    expect(copy.body?.map((command) => command.id)).toEqual(['c2', 'c3']);
    expect(copy.branches?.[0]?.id).toBe('c4');
    expect(copy.branches?.[0]?.body[0]?.id).toBe('c5');
  });
});
