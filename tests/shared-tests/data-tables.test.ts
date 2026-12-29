import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  collectVariables,
  excelAppNeedingNewAgent,
  formatTableAggregates,
  joinedColumns,
  parseDsl,
  parseJoinKeys,
  parseTableAggregates,
  summarizeCommand,
  tableOperationNeedingNewAgent,
  validateCommands,
  variableParts,
  withCanonicalLineNumbers,
  withFormulas,
  withVariableCommands,
} from '@botream/shared';

const parse = (source: string) => parseDsl(source).commands;
const problems = (source: string) => validateCommands(parse(source)).map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`);

const SALES = 'set --name:sales --type:datatable --value:{"columns": ["Department", "Employee", "Amount"]}';
const CUSTOMERS = 'set --name:customers --type:datatable --value:{"columns": ["Id", "Name", "City"]}';

describe('data table operations (datatable join, distinct, groupby, lookup, aggregate, addcolumn --value)', () => {
  it('defines the new actions on datatable and on variable, which they are sent as', () => {
    for (const action of ['join', 'distinct', 'groupby', 'lookup', 'aggregate', 'addcolumn']) {
      expect(COMMAND_DEFINITIONS.datatable.discriminator!.variants[action], action).toBeDefined();
      expect(COMMAND_DEFINITIONS.variable.discriminator!.variants[action], action).toBeDefined();
    }
    const groupby = COMMAND_DEFINITIONS.datatable.discriminator!.variants.groupby!.params;
    expect(groupby.find((param) => param.name === 'aggregates')).toMatchObject({ picker: 'aggregates', columnsOf: ['name'] });
    expect(groupby.find((param) => param.name === 'columns')).toMatchObject({ picker: 'tableColumn', multiple: true });
    const join = COMMAND_DEFINITIONS.datatable.discriminator!.variants.join!.params;
    expect(join.find((param) => param.name === 'on')).toMatchObject({ picker: 'tableColumn', columnsOf: ['name', 'with'] });
  });

  it('reads and writes --aggregates', () => {
    expect(parseTableAggregates('Total=sum(Amount), Orders=count(), avg(Amount), Last = MAX( Date )')).toEqual({
      aggregates: [
        { name: 'Total', function: 'sum', column: 'Amount' },
        { name: 'Orders', function: 'count', column: '' },
        { name: 'Avg_Amount', function: 'avg', column: 'Amount' },
        { name: 'Last', function: 'max', column: 'Date' },
      ],
    });
    expect(parseTableAggregates('X=median(Amount)')).toEqual({ error: expect.stringContaining("Unknown function 'median'") });
    expect(parseTableAggregates('X=sum()')).toEqual({ error: expect.stringContaining('needs a column') });
    expect(parseTableAggregates('Total=sum(A), total=max(B)')).toEqual({ error: expect.stringContaining("Two calculations are named 'total'") });
    expect(parseTableAggregates('Total sum Amount')).toEqual({ error: expect.stringContaining('is not Name=function(Column)') });
    const text = 'Total=sum(Amount), Orders=count()';
    const parsed = parseTableAggregates(text);
    expect('aggregates' in parsed && formatTableAggregates(parsed.aggregates)).toBe(text);
    expect(formatTableAggregates([{ name: '', function: 'min', column: 'Unit Price' }])).toBe('Min_Unit_Price=min(Unit Price)');
  });

  it('reads --on and names the joined columns', () => {
    expect(parseJoinKeys('CustomerId')).toEqual({ keys: [{ left: 'CustomerId', right: 'CustomerId' }] });
    expect(parseJoinKeys('Id=CustomerId, Year')).toEqual({ keys: [{ left: 'Id', right: 'CustomerId' }, { left: 'Year', right: 'Year' }] });
    expect(parseJoinKeys(' ')).toHaveProperty('error');
    expect(parseJoinKeys('a=b=c')).toHaveProperty('error');
    expect(joinedColumns(['OrderId', 'CustomerId', 'Name'], ['Id', 'Name', 'City'], [{ left: 'CustomerId', right: 'Id' }])).toEqual(['OrderId', 'CustomerId', 'Name', 'Id', 'Name_2', 'City']);
    expect(joinedColumns(['Code', 'Qty'], ['code', 'Price'], [{ left: 'Code', right: 'code' }])).toEqual(['Code', 'Qty', 'Price']);
  });

  it('validates the operations', () => {
    expect(
      problems(
        [
          SALES,
          CUSTOMERS,
          'datatable --action:groupby --name:sales --columns:Department --aggregates:"Total=sum(Amount), Orders=count()" --output:summary',
          'datatable --action:join --name:sales --with:$customers$ --on:Employee=Name --type:left --output:joined',
          'datatable --action:distinct --name:sales --columns:"Department, Employee" --output:unique',
          'datatable --action:lookup --name:customers --column:Id --value:2 --return:City --default:unknown --output:city',
          'datatable --action:aggregate --name:sales --function:sum --column:Amount --output:total',
          'datatable --action:addcolumn --name:sales --column:Bonus --value:=$row.Amount$ * 0.1',
        ].join('\n'),
      ),
    ).toEqual([]);
    expect(problems(`${SALES}\ndatatable --action:groupby --name:sales --columns:Department --aggregates:"Total=median(Amount)"`)).toEqual([
      expect.stringContaining("error: --aggregates: Unknown function 'median'"),
    ]);
    expect(problems(`${SALES}\n${CUSTOMERS}\ndatatable --action:join --name:sales --with:$customers$ --on:"a=b=c"`)).toEqual([expect.stringContaining('error: --on:')]);
    expect(problems(`${SALES}\ndatatable --action:aggregate --name:sales --function:median --column:Amount --output:x`)).toEqual([expect.stringContaining('error:')]);
    // $row$ is only known inside addcolumn --value.
    expect(problems(`${SALES}\nlog --message:=$row.Amount$ * 2`)).toEqual([expect.stringContaining('the task has no variable named row')]);
  });

  it('runs as the variable command and lists the formula of addcolumn --value', () => {
    const sent = withFormulas(withVariableCommands(parse(`${SALES}\ndatatable --action:addcolumn --name:sales --column:Bonus --value:=$row.Amount$ * 0.1\ndatatable --action:groupby --name:sales --columns:Department --output:s`)));
    expect(sent[1]).toMatchObject({ type: 'variable', params: { action: 'addcolumn', column: 'Bonus', value: '=$row.Amount$ * 0.1' }, formulas: ['value'] });
    expect(sent[2]).toMatchObject({ type: 'variable', params: { action: 'groupby', columns: 'Department' } });
    // The aggregates editor's text is never a formula.
    expect(withFormulas(parse(`${SALES}\ndatatable --action:groupby --name:sales --columns:Department --aggregates:=x`))[1]!.formulas).toBeUndefined();
  });

  it('is refused to agents without the table-operations capability, stored or as sent', () => {
    const source = [
      SALES,
      'set --name:items --type:list --value:["a"]',
      'list --action:join --name:items --output:text',
      'datatable --action:addcolumn --name:sales --column:Empty',
      'datatable --action:groupby --name:sales --columns:Department --output:s',
    ].join('\n');
    const stored = withCanonicalLineNumbers(parse(source));
    expect(tableOperationNeedingNewAgent(stored)).toBe('the data table action groupby on line 5');
    expect(tableOperationNeedingNewAgent(withVariableCommands(stored))).toBe('the data table action groupby on line 5');
    expect(tableOperationNeedingNewAgent(parse('datatable --action:addcolumn --name:t --column:A --value:1'))).toBe('the data table action addcolumn --value on line 1');
    expect(tableOperationNeedingNewAgent(parse('datatable --action:join --name:t --with:$u$ --on:Id'))).toBe('the data table action join on line 1');
    expect(tableOperationNeedingNewAgent(parse('datatable --action:lookup --name:t --column:A --value:1 --output:x --disabled:true'))).toBeNull();
    expect(tableOperationNeedingNewAgent(parse(source.split('\n').slice(0, 4).join('\n')))).toBeNull();
  });

  it('knows what the operations give back and which columns they have', () => {
    const variables = collectVariables(
      parse(
        [
          'set --name:orders --type:datatable --value:{"columns": ["OrderId", "CustomerId", "Name", "Amount"]}',
          CUSTOMERS,
          'datatable --action:join --name:orders --with:$customers$ --on:CustomerId=Id --output:joined',
          'datatable --action:groupby --name:orders --columns:CustomerId --aggregates:"Total=sum(Amount), count()" --output:summary',
          'datatable --action:distinct --name:orders --columns:CustomerId --output:unique',
          'datatable --action:lookup --name:customers --column:Id --value:1 --output:customer',
          'datatable --action:lookup --name:customers --column:Id --value:1 --return:City --output:city',
          'datatable --action:aggregate --name:orders --function:sum --column:Amount --output:total',
          'datatable --action:addcolumn --name:orders --column:Vat --value:=$row.Amount$ * 0.2',
          'excel --action:readrange --session:x --output:sheet',
          'excel --action:readrange --session:x --header:false --output:cells',
          'set --name:items --type:list --value:["a"]',
          'list --action:join --name:items --output:text',
        ].join('\n'),
      ),
    );
    const byName = Object.fromEntries(variables.map((variable) => [variable.name, variable]));
    expect(byName.joined).toMatchObject({ type: 'datatable', columns: ['OrderId', 'CustomerId', 'Name', 'Amount', 'Id', 'Name_2', 'City'] });
    expect(byName.summary).toMatchObject({ type: 'datatable', columns: ['CustomerId', 'Total', 'Count'] });
    expect(byName.unique).toMatchObject({ type: 'datatable', columns: ['OrderId', 'CustomerId', 'Name', 'Amount'] });
    expect(byName.customer).toMatchObject({ type: 'record', fields: ['Id', 'Name', 'City'] });
    expect(byName.city!.type).toBeUndefined();
    expect(byName.total!.type).toBe('number');
    expect(byName.orders!.columns).toEqual(['OrderId', 'CustomerId', 'Name', 'Amount', 'Vat']);
    expect(byName.sheet!.type).toBe('datatable');
    expect(byName.cells!.type).toBe('list');
    expect(byName.text!.type).toBe('string');
    expect(variableParts(byName.summary!)).toEqual({ shape: 'table', keys: ['CustomerId', 'Total', 'Count'] });
  });

  it('summarizes the operations as sentences', () => {
    const [groupby, join, lookup] = parse(
      [
        'datatable --action:groupby --name:sales --columns:Department --aggregates:"Total=sum(Amount)" --output:summary',
        'datatable --action:join --name:orders --with:$customers$ --on:CustomerId=Id --type:left --output:joined',
        'datatable --action:lookup --name:customers --column:Id --value:$id$ --return:City --output:city',
      ].join('\n'),
    );
    expect(summarizeCommand(groupby!)).toBe('Group sales by Department: Total=sum(Amount) → summary');
    expect(summarizeCommand(join!)).toBe('Join orders with $customers$ on CustomerId=Id (left) → joined');
    expect(summarizeCommand(lookup!)).toBe('Look up $id$ in customers.Id, give City → city');
  });
});

describe('excel through Microsoft Excel (--engine:excel)', () => {
  it('defines the engine and the Excel-only actions', () => {
    const variants = COMMAND_DEFINITIONS.excel.discriminator!.variants;
    expect(variants.open!.params.find((param) => param.name === 'engine')).toMatchObject({ values: ['file', 'excel'], default: 'file' });
    for (const action of ['runmacro', 'refreshall', 'exportpdf', 'autofit']) expect(variants[action], action).toBeDefined();
    expect(
      problems(
        [
          'excel --action:open --file:C:\\data\\sales.xlsm --session:book --engine:excel --visible:false',
          'excel --action:refreshall --session:book',
          'excel --action:runmacro --session:book --macro:Module1.Fix --args:"2026, 10" --output:result',
          'excel --action:autofit --session:book --range:A:D',
          'excel --action:exportpdf --session:book --file:C:\\out\\sales.pdf --scope:workbook',
          'excel --action:close --session:book --save:true',
        ].join('\n'),
      ),
    ).toEqual([]);
    expect(problems('excel --action:open --file:a.xlsx --session:b --engine:libre')).toEqual([expect.stringContaining('error:')]);
  });

  it('is refused to agents without the excel-app capability', () => {
    const stored = withCanonicalLineNumbers(parse(['excel --action:open --file:a.xlsx --session:b', 'excel --action:open --file:c.xlsx --session:d --engine:excel'].join('\n')));
    expect(excelAppNeedingNewAgent(stored)).toBe('excel --engine:excel (Microsoft Excel) on line 2');
    expect(excelAppNeedingNewAgent(parse('excel --action:open --file:a.xlsx --session:b --engine:file'))).toBeNull();
    expect(excelAppNeedingNewAgent(parse('excel --action:exportpdf --session:b --file:a.pdf'))).toBe('excel --action:exportpdf on line 1');
  });
});
