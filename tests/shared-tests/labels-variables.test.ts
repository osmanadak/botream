import { describe, expect, it } from 'vitest';
import { CLAUSE_DEFINITIONS, COMMAND_DEFINITIONS, collectSessions, collectVariables, humanizeIdentifier, renameVariable, serializeDsl } from '@botream/shared';
import { parse } from './helpers.js';

describe('humanizeIdentifier', () => {
  it.each([
    ['open', 'Open'],
    ['getcurrenturl', 'Get current URL'],
    ['readcell', 'Read cell'],
    ['getrowcount', 'Get row count'],
    ['startswith', 'Starts with'],
    ['tostring', 'To string'],
    ['regexreplace', 'Regex replace'],
    ['executejs', 'Execute JS'],
    ['eachfile', 'Each file'],
    ['excelrows', 'Excel rows'],
    ['saveas', 'Save as'],
    ['yesnocancel', 'Yes / No / Cancel'],
    ['automationid', 'Automation ID'],
    ['sqlserver', 'SQL Server'],
    ['>=', '>='],
    ['matches', 'Matches (regex)'],
    ['notcontains', 'Does not contain'],
    ['somethingunknown', 'Somethingunknown'],
  ])('%s → %s', (input, expected) => {
    expect(humanizeIdentifier(input)).toBe(expected);
  });

  it('produces readable labels for every action and type', () => {
    for (const definition of Object.values(COMMAND_DEFINITIONS)) {
      for (const variant of Object.keys(definition.discriminator?.variants ?? {})) {
        const label = humanizeIdentifier(variant);
        expect(label.charAt(0), `${definition.name} ${variant}`).toMatch(/[A-Z]/);
        // No leftover fragments like "Getcurrenturl": long single words must be real words.
        for (const word of label.split(/[\s/]+/)) {
          expect(word.length, `${definition.name} ${variant} → ${label}`).toBeLessThanOrEqual(12);
        }
      }
    }
  });
});

describe('humanizeIdentifier over every option in the registry', () => {
  it('never produces one- or two-letter fragments', () => {
    const values = new Set<string>();
    for (const definition of [...Object.values(COMMAND_DEFINITIONS), ...Object.values(CLAUSE_DEFINITIONS)]) {
      const variants = Object.values(definition.discriminator?.variants ?? {});
      for (const name of Object.keys(definition.discriminator?.variants ?? {})) values.add(name);
      for (const param of [...definition.params, ...variants.flatMap((variant) => variant.params)]) {
        for (const value of param.values ?? []) values.add(value);
      }
    }
    const allowedShort = new Set(['to', 'as', 'of', 'at', 'or', 'by', 'is', 'in', 'no', 'ok', 'id', 'js', 'OK', 'ID', 'JS', '/']);
    for (const value of values) {
      const label = humanizeIdentifier(value);
      for (const word of label.split(' ')) {
        if (!/^[A-Za-z]+$/.test(word)) continue;
        expect(word.length > 2 || allowedShort.has(word) || allowedShort.has(word.toLowerCase()), `${value} → ${label}`).toBe(true);
      }
    }
  });
});

describe('collectVariables', () => {
  it('finds declared variables with types and sources, plus $System$', () => {
    const commands = parse(
      [
        'input --name:orderId --type:string',
        'set --name:total --type:number --value:0',
        'browser --action:open --url:x --output:session',
        'loop --type:range --from:1 --to:3 --variable:i',
        '    restapi --action:get --url:x --output:response',
        'endloop',
        'runtask --name:Other --resultTo:result',
        'set --name:total --value:5',
      ].join('\n'),
    );
    expect(collectVariables(commands)).toEqual([
      { name: 'orderId', type: 'string', source: 'input', commandId: 'n1' },
      { name: 'total', type: 'number', source: 'set', commandId: 'n2', initialValue: '0' },
      { name: 'session', type: 'browser', source: 'browser output', commandId: 'n3' },
      { name: 'i', type: 'number', source: 'loop', commandId: 'n4' },
      { name: 'response', type: 'record', source: 'restapi output', commandId: 'n5' },
      { name: 'result', source: 'runtask output', commandId: 'n6' },
      { name: 'System', type: 'record', source: 'system (built-in)' },
      { name: 'Global', type: 'record', source: 'global values (built-in)', fields: [] },
    ]);
    expect(collectVariables(commands, { globals: ['InvoiceFolder'] }).at(-1)?.fields).toEqual(['InvoiceFolder']);
  });

  it('types ai outputs and knows the fields of extract and classify records', () => {
    const commands = parse(
      [
        'ai --action:ask --prompt:"Summarize" --input:x --output:summary',
        'ai --action:extract --input:x --fields:"InvoiceNo, Total:number, Due date:date" --output:invoice',
        'ai --action:classify --input:x --categories:"A, B" --output:kind',
      ].join('\n'),
    );
    const variables = collectVariables(commands);
    expect(variables.map((variable) => [variable.name, variable.type, variable.fields])).toEqual([
      ['summary', 'string', undefined],
      // Only valid names become fields.
      ['invoice', 'record', ['InvoiceNo', 'Total']],
      ['kind', 'record', ['Label', 'Confidence', 'Reason']],
      ['System', 'record', undefined],
      ['Global', 'record', []],
    ]);
  });
});

describe('collectSessions', () => {
  it('lists session names opened by excel/xml open (and xml create) per kind', () => {
    const commands = parse(
      [
        'excel --action:open --file:"C:\\a.xlsx" --session:Orders',
        'if --condition:$x$',
        '  excel --action:open --file:"C:\\b.xlsx" --session:Report',
        'endif',
        'excel --action:readcell --session:Other --row:1 --col:A --output:v',
        'xml --action:create --session:Doc --root:Root',
      ].join('\n'),
    );
    expect(collectSessions(commands, 'excel')).toEqual(['Orders', 'Report']);
    expect(collectSessions(commands, 'xml')).toEqual(['Doc']);
  });
});
describe('renameVariable', () => {
  const source = [
    'input --name:order --type:record',
    'set --name:orderTotal --type:number --value:0',
    'set --name:total --type:number --value:$order.Amount$',
    'if --condition:$order.Amount$ > 10 and $orderTotal$ < 5',
    '    log --message:"Order $order.Id$ ($ORDER$) of $orders$"',
    'elseif --condition:$order$ = "x"',
    '    set --name:order --value:"new"',
    'endif',
    'loop --type:list --list:$order.Items$ --variable:item',
    '    restapi --action:get --url:https://x/$order$ --output:order',
    'endloop',
    'try',
    'catch --errormessage:order',
    'endtry',
    'runtask --name:Other --input:$order$ --resultTo:Order --otherTo:orderTotal',
  ].join('\n');

  it('renames declarations, outputs and every $reference$, and nothing else', () => {
    const renamed = serializeDsl(renameVariable(parse(source), 'order', 'purchase'));
    // Serialized the same way, so only the renaming is compared (not quoting).
    const expected = (lines: string[]) => serializeDsl(parse(lines.join('\n')));
    expect(renamed).toBe(
      expected([
        'input --name:purchase --type:record',
        'set --name:orderTotal --type:number --value:0',
        'set --name:total --type:number --value:$purchase.Amount$',
        'if --condition:$purchase.Amount$ > 10 and $orderTotal$ < 5',
        '    log --message:"Order $purchase.Id$ ($purchase$) of $orders$"',
        'elseif --condition:$purchase$ = "x"',
        '    set --name:purchase --value:"new"',
        'endif',
        'loop --type:list --list:$purchase.Items$ --variable:item',
        '    restapi --action:get --url:https://x/$purchase$ --output:purchase',
        'endloop',
        'try',
        'catch --errormessage:purchase',
        'endtry',
        'runtask --name:Other --input:$purchase$ --resultTo:purchase --otherTo:orderTotal',
      ]),
    );
  });

  it('leaves JavaScript code alone but renames its inputs', () => {
    const renamed = renameVariable(parse('javascript --code:"return $order$;" --inputs:"order=$order$" --output:order'), 'order', 'purchase');
    expect(renamed[0]?.params).toEqual({ code: 'return $order$;', inputs: 'order=$purchase$', output: 'purchase' });
  });

  it('leaves the original commands untouched', () => {
    const commands = parse(source);
    const before = JSON.stringify(commands);
    renameVariable(commands, 'order', 'purchase');
    expect(JSON.stringify(commands)).toBe(before);
  });
});
