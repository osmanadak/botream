import { describe, expect, it } from 'vitest';
import { COMMAND_DEFINITIONS, collectVariables, humanizeIdentifier } from '@task1/shared';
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

describe('collectVariables', () => {
  it('finds declared variables with types and sources, plus $error', () => {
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
      { name: 'total', type: 'number', source: 'set', commandId: 'n2' },
      { name: 'session', source: 'browser output', commandId: 'n3' },
      { name: 'i', type: 'number', source: 'loop', commandId: 'n4' },
      { name: 'response', type: 'record', source: 'restapi output', commandId: 'n5' },
      { name: 'result', source: 'runtask output', commandId: 'n6' },
      { name: 'error', type: 'record', source: 'catch (built-in)' },
    ]);
  });
});
