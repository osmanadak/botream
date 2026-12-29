import { describe, expect, it } from 'vitest';
import {
  checkTypedValue,
  collectVariables,
  downgradeCommandReferences,
  findOpenReferences,
  findReferences,
  formatDataTableLiteral,
  formatDictionaryLiteral,
  formatListLiteral,
  isVariableReference,
  parseDataTableLiteral,
  parseDsl,
  renameVariable,
  serializeDsl,
  upgradeCommandReferences,
  upgradeReferences,
  validateCommands,
  type Command,
} from '@botream/shared';

const parse = (source: string): Command[] => {
  let next = 0;
  return parseDsl(source, { createId: () => `n${++next}` }).commands;
};

describe('enclosed variable references', () => {
  it('recognizes $name$, properties and indexes; other dollars are text', () => {
    expect(isVariableReference('$items$')).toBe(true);
    expect(isVariableReference('$order.Total$')).toBe(true);
    expect(isVariableReference('$rows[2].Name$')).toBe(true);
    expect(isVariableReference('$items')).toBe(false);
    expect(findReferences('Total: $total$ USD, price $5, US$ and $a$$b$').map((match) => match.text)).toEqual(['$total$', '$a$', '$b$']);
  });

  it('finds references that were not closed', () => {
    expect(findOpenReferences('Hello $name and $done$').map((match) => match.name)).toEqual(['name']);
  });

  it('upgrades the open syntax, leaving enclosed references and code alone', () => {
    expect(upgradeReferences('Order $id: $row.Total, $list[0]')).toBe('Order $id$: $row.Total$, $list[0]$');
    expect(upgradeReferences('already $id$')).toBe('already $id$');
    const commands = upgradeCommandReferences(parse('javascript --code:"return $x" --inputs:$x --output:y\nlog --message:$y'));
    expect(commands[0]!.params.code).toBe('return $x');
    expect(commands[0]!.params.inputs).toBe('$x$');
    expect(commands[1]!.params.message).toBe('$y$');
  });

  it('downgrades for agents that only know the open syntax', () => {
    const [command] = downgradeCommandReferences(parse('log --message:"a $b$ c $d.E$"'));
    expect(command!.params.message).toBe('a $b c $d.E');
  });

  it('renames only whole references', () => {
    const [, log] = renameVariable(parse('set --name:a --type:string\nlog --message:"$a$ $ab$ $a.Length$"'), 'a', 'z');
    expect(log!.params.message).toBe('$z$ $ab$ $z.Length$');
  });
});

describe('validation', () => {
  const problems = (source: string) => validateCommands(parse(source)).map((diagnostic) => `${diagnostic.severity}:${diagnostic.code}`);

  it('warns about a known variable written without its closing $', () => {
    expect(problems('set --name:total --type:number\nlog --message:"Total: $total"')).toEqual(['warning:open-reference']);
    expect(problems('set --name:total --type:number\nlog --message:"Total: $total$ in US$"')).toEqual([]);
    // Unknown names are left alone: `$5`, `$USD`.
    expect(problems('log --message:"$USD 5"')).toEqual([]);
  });

  it('checks variable params and identifiers', () => {
    expect(problems('set --name:items --type:list\nloop --type:list --list:items --variable:item\nendloop')).toEqual(['error:invalid-value']);
    expect(problems('set --name:items --type:list\nloop --type:list --list:$items$ --variable:item\nendloop')).toEqual([]);
    expect(problems('set --name:$x$ --type:string')).toEqual(['error:invalid-value']);
  });

  it('checks typed initial values', () => {
    expect(problems('set --name:n --type:number --value:abc')).toEqual(['error:invalid-value']);
    expect(problems('set --name:n --type:number --value:3.5')).toEqual([]);
    expect(problems('set --name:b --type:boolean --value:yes')).toEqual(['error:invalid-value']);
    expect(problems('set --name:l --type:list --value:["a", 2, true]')).toEqual([]);
    expect(problems('set --name:l --type:list --value:abc')).toEqual(['error:invalid-value']);
    expect(problems('set --name:d --type:dictionary --value:{"a": 1}')).toEqual([]);
    expect(problems('set --name:t --type:datatable --value:{"columns": ["A", "B"], "rows": [[1, "x"]]}')).toEqual([]);
    expect(problems('set --name:t --type:datatable --value:{"columns": ["A", "a"]}')).toEqual(['error:invalid-value']);
    expect(problems('set --name:x --type:number --value:5\nset --name:n --type:number --value:$x$')).toEqual([]);
    expect(problems('input --name:n --type:number --default:x')).toEqual(['error:invalid-value']);
  });

  it('accepts references inside JSON literals', () => {
    expect(checkTypedValue('list', '[$a$, "$b$"]')).toBeNull();
    expect(checkTypedValue('datetime', 'now')).toBeNull();
    expect(checkTypedValue('datetime', '2026-09-30 14:30')).toBeNull();
    expect(checkTypedValue('datetime', 'tomorrow-ish')).not.toBeNull();
  });
});

describe('literals', () => {
  it('formats lists, dictionaries and tables readably and reads them back', () => {
    expect(formatListLiteral(['a', 2, true, null])).toBe('["a", 2, true, null]');
    expect(formatDictionaryLiteral({ name: 'Ali', age: 30 })).toBe('{"name": "Ali", "age": 30}');
    const table = { columns: ['Name', 'Age'], rows: [['Ali Veli', 30]] };
    const text = formatDataTableLiteral(table);
    expect(text).toBe('{"columns": ["Name", "Age"], "rows": [["Ali Veli", 30]]}');
    expect(parseDataTableLiteral(text)).toEqual(table);
    expect(parseDataTableLiteral('[{"A": 1}, {"B": 2}]')).toEqual({ columns: ['A', 'B'], rows: [[1, null], [null, 2]] });
  });

  it('writes JSON values unquoted in the DSL, even with spaces', () => {
    const source = 'set --name:t --type:datatable --value:{"columns": ["Name"], "rows": [["Ali Veli"]]}';
    const commands = parse(source);
    expect(commands[0]!.params.value).toBe('{"columns": ["Name"], "rows": [["Ali Veli"]]}');
    expect(serializeDsl(commands)).toBe(source);
  });

  it('keeps initial values and types of outputs', () => {
    const variables = collectVariables(parse('set --name:l --type:list --value:["a"]\ndatabase --action:query --session:db --query:x --output:rows'));
    expect(variables[0]).toMatchObject({ name: 'l', initialValue: '["a"]' });
    expect(variables[1]).toMatchObject({ name: 'rows', type: 'datatable' });
  });
});
