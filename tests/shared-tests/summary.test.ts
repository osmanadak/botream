import { describe, expect, it } from 'vitest';
import { summarizeCommand, type Command } from '@botream/shared';

const command = (type: string, params: Record<string, string>): Command => ({ id: 'x', type, params }) as Command;

describe('summarizeCommand', () => {
  it.each([
    ['comment', { text: 'Read  the\ninvoices' }, 'Read the invoices'],
    ['set', { name: 'total', type: 'number', value: '0' }, 'total (number) = 0'],
    ['set', { name: 'total' }, 'total'],
    ['log', { message: 'Done', level: 'warning' }, 'Done · warning'],
    ['log', { message: 'Done', level: 'info' }, 'Done'],
    ['delay', { milliseconds: '500' }, '500 ms'],
    ['delay', { seconds: '2' }, '2 s'],
    ['delay', {}, ''],
    ['input', { name: 'who', type: 'string', default: 'World' }, 'who: string = World'],
    ['catch', { errormessage: 'err', errorline: 'line' }, 'message → $err$, line → $line$'],
    ['logtofile', { text: 'x', file: 'C:\\log.txt' }, 'x → C:\\log.txt'],
    ['sendkeys', { keys: '{ENTER}', window: '$notepad$' }, '{ENTER} → $notepad$'],
    ['runtask', { name: 'Child' }, 'Child'],
  ])('%s %j', (type, params, expected) => {
    expect(summarizeCommand(command(type, params))).toBe(expected);
  });

  it.each([
    [{ condition: '$a$ > 1' }, '$a$ > 1'],
    [{ type: 'string', left: '$name$', operator: 'contains', right: 'Inc', ignorecase: 'true' }, '$name$ contains "Inc" (ignore case)'],
    [{ type: 'string', left: '$name$', operator: 'notequals', right: 'x' }, '$name$ ≠ "x"'],
    [{ type: 'string', left: '$name$', operator: 'isempty' }, '$name$ is empty'],
    [{ type: 'string', left: '$name$', operator: 'isnotempty' }, '$name$ is not empty'],
    [{ type: 'number', left: '$count$', operator: '>=', right: '10' }, '$count$ >= 10'],
    [{ type: 'boolean', value: '$ok$', is: 'false' }, '$ok$ is false'],
    [{ type: 'windowexists', window: '$app$', timeout: '5' }, 'Window exists: $app$ (wait 5s)'],
    [{ type: 'fileexists', path: 'C:\\a.txt' }, 'File exists: C:\\a.txt'],
  ])('if %j', (params, expected) => {
    expect(summarizeCommand(command('if', params))).toBe(expected);
  });

  it.each([
    [{ type: 'range', variable: 'i', from: '1', to: '10', step: '2' }, 'i from 1 to 10 step 2'],
    [{ type: 'list', variable: 'item', list: '$items$' }, 'item in $items$'],
    [{ type: 'condition', condition: '$more$' }, 'while $more$'],
    [{ type: 'excelrows', variable: 'row', session: 'Invoices' }, 'row in rows of Invoices'],
    [{ type: 'eachfile', variable: 'f', folder: 'C:\\in', filter: '*.csv' }, 'f in C:\\in (*.csv)'],
    [{ type: 'eachfolder', folder: 'C:\\in' }, 'folder in C:\\in'],
    [{ type: 'unknown' }, ''],
  ])('loop %j', (params, expected) => {
    expect(summarizeCommand(command('loop', params))).toBe(expected);
  });

  it('leads with the action, session and output for generic commands', () => {
    expect(summarizeCommand(command('excel', { action: 'readcell', session: 'Invoices', range: 'B2', output: 'value' }))).toBe(
      'Invoices: Read cell · B2 → value',
    );
    expect(summarizeCommand(command('nosuchcommand', { a: 'b' }))).toBe('');
  });

  it('truncates long text to one line', () => {
    const summary = summarizeCommand(command('comment', { text: 'x'.repeat(200) }));
    expect(summary).toHaveLength(80);
    expect(summary.endsWith('…')).toBe(true);
  });
});
