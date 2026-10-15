import type { Command, CommandClause } from '../types/commands.js';
import { serializeDsl } from './serializer.js';

/**
 * Pairs of indexes (previous, next) of a longest common subsequence of equal keys: the items
 * that stayed the same, in order, around those inserted or removed.
 */
function commonSubsequence(previous: readonly string[], next: readonly string[]): [number, number][] {
  const rows = previous.length;
  const columns = next.length;
  // lengths[i][j]: LCS of previous[i..] and next[j..].
  const lengths = Array.from({ length: rows + 1 }, () => new Array<number>(columns + 1).fill(0));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      lengths[i]![j] = previous[i] === next[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (previous[i] === next[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/**
 * Which previous item each next item continues: unchanged ones (same text) first, then, between
 * them, changed ones of the same type in order. -1 for a new item.
 */
function matchItems<T extends { type: string }>(previous: readonly T[], next: readonly T[], key: (item: T) => string): number[] {
  const matched = new Array<number>(next.length).fill(-1);
  const anchors = commonSubsequence(previous.map(key), next.map(key));
  for (const [from, to] of anchors) matched[to] = from;
  // The gaps between anchors (and before the first / after the last): pair by type, in order.
  const bounds: [number, number][] = [[-1, -1], ...anchors, [previous.length, next.length]];
  for (let gap = 0; gap < bounds.length - 1; gap++) {
    const [previousStart, nextStart] = bounds[gap]!;
    const [previousEnd, nextEnd] = bounds[gap + 1]!;
    const free = new Set<number>();
    for (let index = previousStart + 1; index < previousEnd; index++) free.add(index);
    for (let index = nextStart + 1; index < nextEnd; index++) {
      const candidate = [...free].find((from) => previous[from]!.type === next[index]!.type);
      if (candidate === undefined) continue;
      matched[index] = candidate;
      free.delete(candidate);
    }
  }
  return matched;
}

/**
 * The tree parsed from edited code with the ids of the previous tree kept for the commands that
 * are still there: unchanged commands keep theirs even when lines were added or removed above
 * them, and a changed command keeps the id of the one of the same type it replaced. Selection,
 * folding and breakpoints therefore stay on the same blocks while the code is typed.
 */
export function reconcileIds(previous: readonly Command[], next: readonly Command[]): Command[] {
  const matched = matchItems(previous, next, (command) => serializeDsl([command]));
  return next.map((command, index) => {
    const old = previous[matched[index]!];
    if (!old) return command;
    return {
      ...command,
      id: old.id,
      ...(command.body ? { body: reconcileIds(old.body ?? [], command.body) } : {}),
      ...(command.branches ? { branches: reconcileClauses(old.branches ?? [], command.branches) } : {}),
    };
  });
}

function reconcileClauses(previous: readonly CommandClause[], next: readonly CommandClause[]): CommandClause[] {
  const matched = matchItems(previous, next, (clause) => `${clause.type} ${JSON.stringify(clause.params)} ${serializeDsl(clause.body)}`);
  return next.map((clause, index) => {
    const old = previous[matched[index]!];
    return old ? { ...clause, id: old.id, body: reconcileIds(old.body, clause.body) } : clause;
  });
}
