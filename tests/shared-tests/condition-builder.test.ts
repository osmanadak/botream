import { describe, expect, it } from 'vitest';
import {
  analyzeDsl,
  conditionSyntaxError,
  formatConditionGroup,
  parseConditionGroup,
  type ConditionGroup,
  type ConditionOperator,
  type ConditionRule,
} from '@botream/shared';

const rule = (left: string, operator: ConditionOperator, right = ''): ConditionRule => ({ kind: 'rule', left, operator, right });

function groupOf(text: string): ConditionGroup {
  const parsed = parseConditionGroup(text);
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.group;
}

describe('condition builder', () => {
  it('reads n conditions joined by and', () => {
    expect(groupOf('$a$ = 1 and $b$ > 2 and $c$ contains "x"')).toEqual({
      kind: 'group',
      join: 'and',
      items: [rule('$a$', '=', '1'), rule('$b$', '>', '2'), rule('$c$', 'contains', 'x')],
    });
  });

  it('reads parentheses as a group inside the group', () => {
    expect(groupOf('$total$ > 100 and ($status$ = "New" or $status$ = "Open")')).toEqual({
      kind: 'group',
      join: 'and',
      items: [
        rule('$total$', '>', '100'),
        { kind: 'group', join: 'or', items: [rule('$status$', '=', 'New'), rule('$status$', '=', 'Open')] },
      ],
    });
  });

  it('keeps the precedence of and over or as a group', () => {
    const group = groupOf('$a$ = 1 and $b$ = 2 or $c$ = 3');
    expect(group.join).toBe('or');
    expect(group.items[0]).toEqual({ kind: 'group', join: 'and', items: [rule('$a$', '=', '1'), rule('$b$', '=', '2')] });
    expect(formatConditionGroup(group)).toBe('($a$ = 1 and $b$ = 2) or $c$ = 3');
  });

  it('reads the tests that have no right value', () => {
    expect(groupOf('$ok$ and !$failed$ and $name$ = "" and $mail$ != "" and !($text$ contains "error")').items).toEqual([
      rule('$ok$', 'istrue'),
      rule('$failed$', 'isfalse'),
      rule('$name$', 'isempty'),
      rule('$mail$', 'isnotempty'),
      rule('$text$', 'notcontains', 'error'),
    ]);
  });

  it('writes what it reads', () => {
    for (const text of [
      '$a$ = 1',
      '$a$ = 1 and $b$ >= 2.5',
      '$total$ > 100 and ($status$ = "New" or ($status$ = "Open" and $owner$ != "")) and !$locked$',
      '$name$ startswith "Ali" or $name$ matches "^B.*" or !($name$ contains "x")',
      '$flag$ = true or $value$ = null',
    ]) {
      expect(formatConditionGroup(groupOf(text))).toBe(text);
    }
  });

  it('quotes text, but not references, numbers and true/false/null', () => {
    const group: ConditionGroup = {
      kind: 'group',
      join: 'or',
      items: [rule('$order.Status$', '=', 'In progress'), rule('$list[0]$', '<', '-3'), rule('$x$', '!=', 'FALSE'), rule('$y$', '=', 'file_$n$.txt')],
    };
    expect(formatConditionGroup(group)).toBe('$order.Status$ = "In progress" or $list[0]$ < -3 or $x$ != FALSE or $y$ = "file_$n$.txt"');
  });

  it('leaves out conditions without a value to test and empty groups', () => {
    const group: ConditionGroup = {
      kind: 'group',
      join: 'and',
      items: [rule('', '='), rule('$a$', '=', '1'), { kind: 'group', join: 'or', items: [rule('', '=')] }, { kind: 'group', join: 'or', items: [rule('$b$', 'isempty')] }],
    };
    expect(formatConditionGroup(group)).toBe('$a$ = 1 and $b$ = ""');
    expect(formatConditionGroup({ kind: 'group', join: 'and', items: [rule('', '=')] })).toBeUndefined();
  });

  it('reads empty text as an empty group', () => {
    expect(parseConditionGroup('')).toEqual({ group: { kind: 'group', join: 'and', items: [] } });
  });

  it('leaves to text what it cannot show', () => {
    expect(parseConditionGroup('!($a$ = 1 or $b$ = 2)')).toEqual({ error: 'This condition can only be edited as text' });
    expect(parseConditionGroup('($a$ = 1) = true')).toEqual({ error: 'This condition can only be edited as text' });
  });

  it('refuses what the agent would refuse', () => {
    expect(conditionSyntaxError('$a$ = "x')).toBe('Unterminated string in condition: $a$ = "x');
    expect(conditionSyntaxError('($a$ = 1')).toBe("Missing ')' in condition: ($a$ = 1");
    expect(conditionSyntaxError('$a$ =')).toBe('Incomplete condition: $a$ =');
    expect(conditionSyntaxError('$a$ = 1 2')).toBe("Unexpected '2' in condition: $a$ = 1 2");
    expect(conditionSyntaxError('$a$ = 1 AND ($b$ CONTAINS "x" Or $c$=active)')).toBeNull();
    expect(parseConditionGroup('$a$ = "x')).toEqual({ error: 'Unterminated string in condition: $a$ = "x' });
  });

  it('reports a condition the agent would refuse when the task is checked', () => {
    const result = analyzeDsl('if --condition:"($count$ > 5"\nendif');
    expect(result.diagnostics.map((diagnostic) => diagnostic.message)).toContain("--condition: Missing ')' in condition: ($count$ > 5");
  });
});
