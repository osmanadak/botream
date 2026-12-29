import { describe, expect, it } from 'vitest';
import { checkHumanTaskValues, formatHumanTaskFields, parseDsl, parseHumanTaskFields, validateCommands } from '@botream/shared';

describe('human task forms', () => {
  it('reads --fields with types, choices, required and read-only fields', () => {
    const parsed = parseHumanTaskFields('InvoiceNo, Total:number, Date:date, Status:choice(Open|On hold|Closed), Note:multiline, Approved:boolean', 'Total, date', 'InvoiceNo');
    expect(parsed).toEqual({
      fields: [
        { name: 'InvoiceNo', type: 'text', required: false, readonly: true },
        { name: 'Total', type: 'number', required: true, readonly: false },
        { name: 'Date', type: 'date', required: true, readonly: false },
        { name: 'Status', type: 'choice', options: ['Open', 'On hold', 'Closed'], required: false, readonly: false },
        { name: 'Note', type: 'multiline', required: false, readonly: false },
        { name: 'Approved', type: 'boolean', required: false, readonly: false },
      ],
    });
  });

  it('writes the form back as --fields, --required and --readonly (the editor list)', () => {
    const text = 'InvoiceNo, Total:number, Date:date, Status:choice(Open|On hold|Closed), Note:multiline, Approved:boolean';
    const parsed = parseHumanTaskFields(text, 'Total, Date', 'InvoiceNo');
    if (!('fields' in parsed)) throw new Error(parsed.error);
    expect(formatHumanTaskFields(parsed.fields)).toEqual({ fields: text, required: 'Total, Date', readonly: 'InvoiceNo' });
    // A row still without a name is left out; empty lists are not written.
    expect(formatHumanTaskFields([{ name: ' ', type: 'text', required: true, readonly: false }, { name: 'A', type: 'text', required: false, readonly: false }])).toEqual({
      fields: 'A',
      required: undefined,
      readonly: undefined,
    });
  });

  it.each([
    ['', 'The form needs at least one field'],
    ['Total:money', 'Unknown field type "money"'],
    ['Invoice no', 'may contain letters, digits and _ only'],
    ['Outcome', '"Outcome" is used by the result itself'],
    ['A, a', 'Field a is listed twice'],
    ['Kind:choice()', 'needs its options'],
    ['Kind:text(A|B)', 'Only choice fields take options'],
  ])('refuses %j', (spec, problem) => {
    const parsed = parseHumanTaskFields(spec);
    expect('error' in parsed && parsed.error).toContain(problem);
  });

  it('refuses --required names that are not fields', () => {
    expect(parseHumanTaskFields('Total:number', 'Amount')).toEqual({ error: '--required names Amount, which is not a field' });
  });

  it('checks what the person entered; read-only fields keep the task values', () => {
    const parsed = parseHumanTaskFields('InvoiceNo, Total:number, Date:date, Status:choice(Open|Closed), Approved:boolean', 'Total', 'InvoiceNo');
    if ('error' in parsed) throw new Error(parsed.error);
    const original = { InvoiceNo: 'F-1', Total: 10, Date: null, Status: null, Approved: false };
    expect(checkHumanTaskValues(parsed.fields, { InvoiceNo: 'changed', Total: '12,5', Date: '2026-10-05T00:00:00Z', Status: 'Closed', Approved: 'true' }, original)).toEqual({
      values: { InvoiceNo: 'F-1', Total: 12.5, Date: '2026-10-05', Status: 'Closed', Approved: true },
    });
    expect(checkHumanTaskValues(parsed.fields, { Total: '' }, original)).toEqual({ error: 'Total is required' });
    expect(checkHumanTaskValues(parsed.fields, { Total: 'abc' }, original)).toEqual({ error: 'Total must be a number' });
    expect(checkHumanTaskValues(parsed.fields, { Total: 1, Date: '5.10.2026' }, original)).toEqual({ error: 'Date must be a date (yyyy-MM-dd)' });
    expect(checkHumanTaskValues(parsed.fields, { Total: 1, Status: 'Maybe' }, original)).toEqual({ error: 'Status must be one of Open, Closed' });
  });

  it('validates the humantask command', () => {
    const problems = (code: string) => validateCommands(parseDsl(code).commands).filter((problem) => problem.severity === 'error').map((problem) => problem.message);
    expect(
      problems(
        [
          'set --name:invoice --type:record --value:{"InvoiceNo": "F-1", "Total": 10}',
          'humantask --action:ask --title:"Check invoice $invoice.InvoiceNo$" --fields:"InvoiceNo, Total:number" --values:$invoice$ --readonly:InvoiceNo --outcomes:"Approve, Reject" --assignee:"User, ali" --file:"C:\\In\\invoice.pdf" --timeout:60 --output:review',
          'log --message:"$review.Outcome$ by $review.CompletedBy$"',
          'humantask --action:create --title:Later --fields:Note --output:taskId',
          'humantask --action:wait --id:$taskId$ --output:later',
          'humantask --action:get --id:$taskId$ --output:state',
          'humantask --action:cancel --id:$taskId$',
        ].join('\n'),
      ),
    ).toEqual([]);
    expect(problems('humantask --action:ask --title:x --fields:Note').join(' ')).toContain('output');
    expect(problems('humantask --action:wait --output:r').join(' ')).toContain('id');
  });
});
