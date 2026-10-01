import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  COMMAND_NAMES,
  COMMAND_CATEGORIES,
  commandListSchema,
  validateCommands,
  type Command,
} from '@task1/shared';
import { analyze, codes } from './helpers.js';

describe('params', () => {
  it('reports missing required params', () => {
    const diagnostics = analyze('log --level:info');
    expect(diagnostics).toMatchObject([{ code: 'missing-param', message: 'Missing required parameter --message', line: 1 }]);
  });

  it('reports unknown params with a suggestion and points at the param', () => {
    const diagnostics = analyze('log --mesage:hi');
    expect(codes(diagnostics).sort()).toEqual(['missing-param', 'unknown-param']);
    const diagnostic = diagnostics.find((d) => d.code === 'unknown-param');
    expect(diagnostic).toMatchObject({ code: 'unknown-param', param: 'mesage', column: 5 });
    expect(diagnostic?.message).toContain("Did you mean 'message'?");
  });

  it('validates the discriminator value with a suggestion', () => {
    const [diagnostic] = analyze('browser --action:opne');
    expect(diagnostic?.code).toBe('invalid-value');
    expect(diagnostic?.message).toContain("Did you mean 'open'?");
  });

  it('requires the discriminator when mandatory', () => {
    expect(codes(analyze('capture --dompath:"//a"'))).toEqual(['missing-param']);
  });

  it('allows set without --type (re-assignment)', () => {
    expect(analyze('set --name:counter --value:5')).toEqual([]);
  });

  it('checks params per variant', () => {
    expect(codes(analyze('capture --action:type --dompath:"//input"'))).toEqual(['missing-param']);
    expect(codes(analyze('capture --action:click --dompath:"//a" --value:x'))).toEqual(['unknown-param']);
    expect(codes(analyze('set --name:w --type:window --vault:x'))).toEqual(['unknown-param']);
  });

  it.each([
    ['delay --seconds:abc', 'expected a number'],
    ['delay --seconds:$wait$', null],
    ['delay --seconds:-1.5', null],
    ['browser --action:open --headless:yes', 'expected true, false'],
    ['log --message:x --level:verbose', 'expected one of: debug, info, warning, error'],
    ['messagebox --title:a --message:b --output:$choice$', "without '$'"],
    ['messagebox --title:a --message:b --output:1abc', 'not a valid variable name'],
    ['window --action:close --window:notepadWin', "did you mean '$notepadWin$'"],
    ['loop --type:list --list:$data.Items[0]$ --variable:x\nendloop', null],
    ['if --condition:\nendif', 'must not be empty'],
    ['variable --action:regexreplace --name:s --pattern:x --replacement:""', null],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) {
      expect(diagnostics).toEqual([]);
    } else {
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.message).toContain(expected);
    }
  });

  it.each([
    ['wait --type:fileexists --path:"C:\\In\\*.xlsx" --timeout:60', null],
    ['wait --type:foldernotexists --path:C:\\Temp\\job --output:gone', null],
    ['wait --type:windownotexists --window:$erp$', null],
    ['wait --type:screenchange', null],
    ['wait --type:screenchange --window:$erp$ --until:stable --stablefor:3 --x:0 --y:40 --width:800 --height:500 --tolerance:1', null],
    ['wait --type:screenchange --until:soon', 'expected one of: change, stable'],
    ['wait --type:desktopelementgone --window:$erp$ --by:name --target:Loading', null],
    ['wait --type:desktopelement --window:$erp$ --target:Save', 'Missing required parameter --by'],
    ['wait --type:elementgone --browser:$web$ --dompath:".spinner"', null],
    ['wait --type:pageload --browser:$web$', null],
    ['wait --type:fileexists --path:a.txt --browser:$web$', 'Unknown parameter'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['restapi --action:get --url:https://api.example.com/orders --query:"page=1,search=$term$" --output:response', null],
    ['json --action:getvalue --source:$response.Json$ --path:"data.items[0].name" --output:name', null],
    ['json --action:getvalue --source:$response.Json$ --path:data.total --default:0 --output:total', null],
    ['json --action:setvalue --name:request --path:customer.id --value:42 --valuetype:number', null],
    ['json --action:setvalue --name:request --path:x --value:1 --valuetype:decimal', 'expected one of: auto, string, number, boolean, json'],
    ['json --action:todatatable --source:$response.Json$ --path:data.items --output:rows', null],
    ['json --action:count --source:$response.Json$ --output:n', null],
    ['json --action:stringify --source:$request$ --indent:true --output:body', null],
    ['json --action:getvalue --source:$response.Json$ --output:x', 'Missing required parameter --path'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['javascript --code:"return price * (1 + rate);" --inputs:"$price$,rate=0.18" --output:gross', null],
    ['javascript --code:"const s = `${a}`;`nreturn s;" --output:s --timeout:5', null],
    ['javascript --inputs:$price$ --output:x', 'Missing required parameter --code'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['try\n    log --message:a\ncatch\n    log --message:b\nfinally\n    log --message:c\nendtry', null],
    ['try\n    log --message:a\nfinally\n    log --message:c\nendtry', null],
    ['try\n    log --message:a\nendtry', "'try' block requires a 'catch' or 'finally' section"],
    ['try\nfinally\ncatch\nendtry', "'catch' cannot come after 'finally'"],
    ['try\ncatch\nfinally\nfinally\nendtry', "can only have one 'finally'"],
  ])('try/catch/finally: %s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it('requires at least one of --seconds / --milliseconds for delay', () => {
    expect(codes(analyze('delay'))).toEqual(['missing-param']);
  });

  it('lets runtask pass arbitrary input/output mappings', () => {
    expect(analyze('runtask --name:Other --customerId:$id$ --totalTo:total')).toEqual([]);
  });

  it('does not repeat param errors on lines that already have syntax errors', () => {
    expect(codes(analyze('log --message:"unterminated'))).toEqual(['unterminated-string']);
  });
});

describe('semantics', () => {
  it('rejects break/continue outside loops', () => {
    expect(codes(analyze('break'))).toEqual(['outside-loop']);
    expect(codes(analyze('if --condition:$x$\n  continue\nendif'))).toEqual(['outside-loop']);
    expect(analyze('loop --type:condition --condition:$x$\n  if --condition:$y$\n    break\n  endif\nendloop')).toEqual([]);
  });

  it('requires input/output declarations at the top (comments allowed before)', () => {
    expect(analyze('comment --text:x\ninput --name:a --type:string\noutput --name:b --type:number\nlog --message:go')).toEqual([]);
    expect(codes(analyze('log --message:go\ninput --name:a --type:string'))).toEqual(['declaration-position']);
    expect(codes(analyze('if --condition:$x$\n  output --name:b --type:string\nendif'))).toEqual(['declaration-position']);
  });

  it('rejects duplicate input/output names', () => {
    expect(codes(analyze('input --name:a --type:string\noutput --name:A --type:string'))).toEqual(['duplicate-declaration']);
  });

  it('requires a catch section in try', () => {
    expect(codes(analyze('try\n  log --message:x\nendtry'))).toEqual(['missing-clause']);
  });

  it('rejects clauses in the wrong order or repeated', () => {
    expect(codes(analyze('if --condition:$a$\nelse\nelseif --condition:$b$\nendif'))).toEqual(['clause-order']);
    expect(codes(analyze('if --condition:$a$\nelse\nelse\nendif'))).toEqual(['duplicate-clause']);
    expect(codes(analyze('try\ncatch\ncatch\nendtry'))).toEqual(['duplicate-clause']);
  });

  it('validates clause params', () => {
    expect(codes(analyze('if --condition:$a$\nelseif\nendif'))).toEqual(['missing-param']);
    expect(codes(analyze('if --condition:$a$\nelse --condition:$b$\nendif'))).toEqual(['unknown-param']);
  });
});

describe('JSON model from the blocks editor', () => {
  it('rejects nested commands under simple commands', () => {
    const commands: Command[] = [
      { id: 'a', type: 'log', params: { message: 'x' }, body: [{ id: 'b', type: 'break', params: {} }] },
    ];
    expect(codes(validateCommands(commands))).toContain('unexpected-body');
  });

  it('rejects a clause attached to the wrong block', () => {
    const commands: Command[] = [
      {
        id: 'a',
        type: 'loop',
        params: { type: 'condition', condition: '$x$' },
        body: [],
        branches: [{ id: 'b', type: 'catch', params: {}, body: [] }],
      },
    ];
    expect(codes(validateCommands(commands))).toEqual(['unexpected-clause']);
  });

  it('reports the command id so the editor can highlight the block', () => {
    const commands: Command[] = [{ id: 'block-42', type: 'log', params: {} }];
    expect(validateCommands(commands)[0]).toMatchObject({ commandId: 'block-42', code: 'missing-param' });
  });
});

describe('commandListSchema', () => {
  const valid: Command[] = [
    { id: 'a', type: 'set', params: { name: 'n', type: 'number', value: '1' } },
    {
      id: 'b',
      type: 'try',
      params: {},
      body: [{ id: 'c', type: 'log', params: { message: '$n$' } }],
      branches: [{ id: 'd', type: 'catch', params: {}, body: [] }],
    },
  ];

  it('accepts a valid tree', () => {
    expect(commandListSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects malformed JSON shapes', () => {
    expect(commandListSchema.safeParse([{ id: 'a', type: 'nope', params: {} }]).success).toBe(false);
    expect(commandListSchema.safeParse([{ id: 'a', type: 'log', params: { message: 5 } }]).success).toBe(false);
    expect(commandListSchema.safeParse([{ type: 'log', params: {} }]).success).toBe(false);
  });

  it('rejects trees that fail command validation', () => {
    const result = commandListSchema.safeParse([{ id: 'x', type: 'log', params: {} }]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Missing required parameter --message');
  });
});

describe('command definitions', () => {
  it('define every command exactly once with a known category', () => {
    for (const name of COMMAND_NAMES) {
      const definition = COMMAND_DEFINITIONS[name];
      expect(definition.name).toBe(name);
      expect(COMMAND_CATEGORIES).toContain(definition.category);
    }
  });

  it('never define the same param twice for any variant', () => {
    for (const definition of Object.values(COMMAND_DEFINITIONS)) {
      const variants = Object.values(definition.discriminator?.variants ?? { base: { params: [] } });
      for (const variant of variants) {
        const names = [...definition.params, ...variant.params].map((param) => param.name);
        expect(new Set(names).size, `${definition.name}: ${names.join(',')}`).toBe(names.length);
      }
    }
  });

  it('give every enum param its allowed values', () => {
    for (const definition of Object.values(COMMAND_DEFINITIONS)) {
      const variants = Object.values(definition.discriminator?.variants ?? {});
      for (const param of [...definition.params, ...variants.flatMap((variant) => variant.params)]) {
        if (param.kind === 'enum') expect(param.values?.length, `${definition.name} --${param.name}`).toBeGreaterThan(0);
      }
    }
  });
});
