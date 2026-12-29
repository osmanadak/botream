import { describe, expect, it } from 'vitest';
import { parseDsl, reconcileIds, serializeDsl, type Command } from '@botream/shared';

/** Parses DSL text (fresh ids each time, like the code editor does on every edit). */
function parse(text: string): Command[] {
  const parsed = parseDsl(text);
  expect(parsed.diagnostics).toEqual([]);
  return parsed.commands;
}

const ids = (commands: readonly Command[]): string[] => commands.map((command) => command.id);

describe('reconcileIds', () => {
  const before = parse(['log --message:"one"', 'set --variable:a --value:1', 'log --message:"two"'].join('\n'));

  it('keeps the ids of unchanged commands when a line of another type is added above them', () => {
    const after = reconcileIds(before, parse(['comment --text:"new"', 'log --message:"one"', 'set --variable:a --value:1', 'log --message:"two"'].join('\n')));
    expect(ids(after).slice(1)).toEqual(ids(before));
    expect(before.map((command) => command.id)).not.toContain(after[0]!.id);
  });

  it('keeps the ids when a line is removed above them', () => {
    const after = reconcileIds(before, parse(['set --variable:a --value:1', 'log --message:"two"'].join('\n')));
    expect(ids(after)).toEqual(ids(before).slice(1));
  });

  it('keeps the id of a command being typed in (changed text, same place and type)', () => {
    const after = reconcileIds(before, parse(['log --message:"one!"', 'set --variable:a --value:1', 'log --message:"two"'].join('\n')));
    expect(ids(after)).toEqual(ids(before));
  });

  it('keeps the ids inside blocks and clauses', () => {
    const tree = parse(['if --condition:"1 = 1"', '    log --message:"in"', 'else', '    log --message:"out"', 'endif'].join('\n'));
    const edited = parse(['comment --text:"x"', 'if --condition:"1 = 1"', '    comment --text:"y"', '    log --message:"in"', 'else', '    log --message:"out"', 'endif'].join('\n'));
    const after = reconcileIds(tree, edited);
    const block = after[1]!;
    expect(block.id).toBe(tree[0]!.id);
    expect(block.body![1]!.id).toBe(tree[0]!.body![0]!.id);
    expect(block.branches![0]!.id).toBe(tree[0]!.branches![0]!.id);
    expect(block.branches![0]!.body[0]!.id).toBe(tree[0]!.branches![0]!.body[0]!.id);
    expect(serializeDsl(after)).toBe(serializeDsl(edited));
  });
});
