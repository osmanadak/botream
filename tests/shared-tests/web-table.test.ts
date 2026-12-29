import { describe, expect, it } from 'vitest';
import { collectVariables, humanizeIdentifier, parseDsl, serializeDsl, summarizeCommand, validateCommands, variableParts, type Command } from '@botream/shared';

const parse = (source: string): Command[] => parseDsl(source).commands;
const codes = (source: string) => validateCommands(parse(source)).map((diagnostic) => diagnostic.code);

describe('capture --action:gettable and loop --type:datatable', () => {
  const source = [
    'capture --action:gettable --dompath:"#orders td" --output:orders',
    'loop --type:datatable --table:$orders$ --variable:row',
    '    log --message:$row.Customer$',
    'endloop',
  ].join('\n');

  it('are valid, round-trip and need their parameters', () => {
    expect(codes(source)).toEqual([]);
    expect(serializeDsl(parse(source))).toBe(source);
    expect(codes('capture --action:gettable --dompath:table')).toEqual(['missing-param']);
    expect(codes(['loop --type:datatable --variable:row', 'endloop'].join('\n'))).toEqual(['missing-param']);
    expect(codes('capture --action:gettable --dompath:table --header:false --output:t')).toEqual([]);
  });

  it('types the table and its row variable', () => {
    const variables = Object.fromEntries(collectVariables(parse(source)).map((variable) => [variable.name, variable]));
    expect(variables.orders?.type).toBe('datatable');
    expect(variables.row?.type).toBe('record');
  });

  it('offers the columns of a declared table on the row', () => {
    const variables = collectVariables(
      parse(
        [
          'set --name:people --type:datatable --value:{"columns": ["Name", "Age"], "rows": []}',
          'loop --type:datatable --table:$people$ --variable:person',
          'endloop',
        ].join('\n'),
      ),
    );
    const person = variables.find((variable) => variable.name === 'person')!;
    expect(variableParts(person)).toEqual({ shape: 'keyed', keys: ['Name', 'Age'] });
  });

  it('reads well in the editor', () => {
    expect(humanizeIdentifier('gettable')).toBe('Get table');
    expect(humanizeIdentifier('datatable')).toBe('Data table');
    expect(summarizeCommand(parse(source)[1]!)).toBe('row in rows of $orders$');
  });
});
