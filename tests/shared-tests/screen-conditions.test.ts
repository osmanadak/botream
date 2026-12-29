import { describe, expect, it } from 'vitest';
import {
  parseDsl,
  screenConditionNeedingNewAgent,
  screenPictureOf,
  serializeDsl,
  summarizeCommand,
  validateCommands,
  withFallbackLocators,
  withScreenConditionCommands,
  type Command,
} from '@botream/shared';
import { analyze, codes, parse, shape } from './helpers.js';

const PICTURE = '4f1d2c3b-aaaa-4bbb-8ccc-123456789abc';
const WEB_PROPERTIES = '{"match": {"tag": "button", "id": "btnSave"}, "other": {"text": "Save"}}';
const DESKTOP_PROPERTIES = '{"match": {"controltype": "Button", "name": "OK"}, "other": {"automationid": "btnOk"}}';

/** The tree without ids and lines, for comparing shapes. */
function plain(commands: readonly Command[]): unknown {
  return commands.map((command) => ({
    type: command.type,
    params: command.params,
    ...(command.body ? { body: plain(command.body) } : {}),
    ...(command.branches ? { branches: command.branches.map((clause) => ({ type: clause.type, params: clause.params, body: plain(clause.body) })) } : {}),
  }));
}

describe('element and picture conditions (if / elseif)', () => {
  it.each([
    'if --type:elementexists --dompath:#save',
    'if --type:elementexists --browser:$page$ --dompath:"//button[@id=`"save`"]" --frame:#pay --timeout:5',
    'if --type:elementnotexists --dompath:.spinner --timeout:30',
    'if --type:desktopelementexists --window:$erp$ --by:name --target:OK',
    'if --type:desktopelementnotexists --window:$erp$ --by:automationid --target:lblBusy --timeout:10',
    `if --type:imageexists --image:${PICTURE} --similarity:85`,
    `if --type:imagenotexists --image:"C:\\pics\\spinner.png" --window:$erp$ --timeout:20`,
  ])('%s is valid and round-trips', (header) => {
    const source = `browser --action:open --url:https://example.com --output:page\nset --name:erp --type:window --title:ERP*\n${header}\n    log --message:ok\nendif`;
    expect(analyze(source)).toEqual([]);
    expect(shape(parse(serializeDsl(parse(source))))).toEqual(shape(parse(source)));
  });

  it('works on elseif too, with the object properties of a captured element', () => {
    const source = [
      'set --name:erp --type:window --title:ERP*',
      `if --type:elementexists --dompath:#btnSave --properties:${WEB_PROPERTIES}`,
      `elseif --type:desktopelementexists --window:$erp$ --by:name --target:OK --properties:${DESKTOP_PROPERTIES}`,
      `elseif --type:imageexists --image:${PICTURE} --timeout:3`,
      'else',
      'endif',
    ].join('\n');
    expect(analyze(source)).toEqual([]);
  });

  it('checks the params of each condition type', () => {
    expect(codes(analyze('if --type:elementexists\nendif'))).toEqual(['missing-param']);
    expect(codes(analyze('if --type:desktopelementexists --window:erp --by:name --target:OK\nendif'))).toEqual(['invalid-value']);
    expect(codes(analyze('if --type:desktopelementexists --window:"ERP" --by:css --target:OK\nendif'))).toContain('invalid-value');
    expect(codes(analyze('if --type:imageexists\nendif'))).toEqual(['missing-param']);
    expect(codes(analyze(`if --type:imageexists --image:${PICTURE} --timeout:soon\nendif`))).toEqual(['invalid-value']);
    expect(codes(analyze(`if --type:imageexists --image:${PICTURE} --dompath:#x\nendif`))).toEqual(['unknown-param']);
  });

  it('adds wait --type:image and imagegone', () => {
    expect(analyze(`wait --type:image --image:${PICTURE} --timeout:20 --output:shown`)).toEqual([]);
    expect(analyze('set --name:erp --type:window --title:ERP*\nwait --type:imagegone --image:"C:\\pics\\busy.png" --window:$erp$ --similarity:80')).toEqual([]);
    expect(codes(analyze('wait --type:image'))).toEqual(['missing-param']);
  });

  it.each([
    [`if --type:elementexists --dompath:#btnSave --properties:${WEB_PROPERTIES}`, 'Web element exists: Save button'],
    ['if --type:elementnotexists --dompath:.spinner --timeout:30', 'Web element does not exist: .spinner (wait 30s)'],
    [`if --type:desktopelementexists --window:$erp$ --by:name --target:OK --properties:${DESKTOP_PROPERTIES}`, 'Desktop element exists: OK button in $erp$'],
    ['if --type:desktopelementnotexists --window:$erp$ --by:automationid --target:lblBusy --timeout:5', 'Desktop element does not exist: lblBusy in $erp$ (wait 5s)'],
    [`if --type:imageexists --image:${PICTURE}`, 'Picture exists: the marked picture'],
    ['if --type:imagenotexists --image:"C:\\pics\\spinner.png" --window:$erp$ --timeout:20', 'Picture does not exist: spinner.png in $erp$ (wait 20s)'],
  ])('summary of %s', (header, expected) => {
    expect(summarizeCommand(parse(`${header}\nendif`)[0]!)).toBe(expected);
  });

  it('gives element conditions their fallback locators at dispatch, on if and elseif', () => {
    const { commands } = parseDsl(
      [
        'set --name:erp --type:window --title:ERP*',
        `if --type:elementexists --dompath:#btnSave --properties:${WEB_PROPERTIES}`,
        `elseif --type:desktopelementnotexists --window:$erp$ --by:name --target:OK --properties:${DESKTOP_PROPERTIES}`,
        'endif',
      ].join('\n'),
    );
    const sent = withFallbackLocators(commands);
    expect(sent[1]!.params.fallback).toBe('//button[@id="btnSave"] || //button[normalize-space(.)="Save"]');
    expect(sent[1]!.branches![0]!.params.fallback).toBe('//Button[@Name="OK"] || //Button[@AutomationId="btnOk"] || automationid=btnOk');
    expect(commands[1]!.params.fallback).toBeUndefined(); // the stored task is untouched
  });

  it('collects the marked pictures of image conditions and waits', () => {
    const { commands } = parseDsl(
      [
        `if --type:imageexists --image:${PICTURE.toUpperCase()}`,
        `elseif --type:imagenotexists --image:${PICTURE}`,
        'endif',
        `wait --type:imagegone --image:${PICTURE}`,
        'wait --type:image --image:"C:\\a.png"',
      ].join('\n'),
    );
    expect(screenPictureOf(commands[0]!)).toBe(PICTURE);
    expect(screenPictureOf(commands[0]!.branches![0]!)).toBe(PICTURE);
    expect(screenPictureOf(commands[1]!)).toBe(PICTURE);
    expect(screenPictureOf(commands[2]!)).toBeUndefined(); // a file on the agent
  });
});

describe('screen conditions for agents that predate them', () => {
  it('turns a condition into a check and if --type:boolean', () => {
    const { commands } = parseDsl(
      [
        'if --type:elementexists --dompath:#save --fallback:#saveOld',
        '    log --message:shown',
        'endif',
        'if --type:elementnotexists --dompath:.spinner --timeout:10',
        'endif',
        'set --name:erp --type:window --title:ERP*',
        'if --type:desktopelementnotexists --window:$erp$ --by:name --target:Busy',
        'endif',
        `if --type:imagenotexists --image:${PICTURE}`,
        'endif',
        `if --type:imageexists --image:${PICTURE} --timeout:4`,
        'endif',
      ].join('\n'),
    );
    const sent = withScreenConditionCommands(withFallbackLocators(commands));
    expect(plain(sent)).toEqual([
      // A web wait of 0 would not end: "now" is a short look.
      { type: 'wait', params: { type: 'element', dompath: '#save', fallback: '#saveOld', timeout: '0.1', output: '_botreamCondition1' } },
      { type: 'if', params: { type: 'boolean', value: '$_botreamCondition1$', is: 'true' }, body: [{ type: 'log', params: { message: 'shown' } }], branches: [] },
      { type: 'wait', params: { type: 'elementgone', dompath: '.spinner', timeout: '10', output: '_botreamCondition2' } },
      { type: 'if', params: { type: 'boolean', value: '$_botreamCondition2$', is: 'true' }, body: [], branches: [] },
      { type: 'set', params: { name: 'erp', type: 'window', title: 'ERP*' } },
      { type: 'wait', params: { type: 'desktopelementgone', window: '$erp$', by: 'name', target: 'Busy', timeout: '0', output: '_botreamCondition3' } },
      { type: 'if', params: { type: 'boolean', value: '$_botreamCondition3$', is: 'true' }, body: [], branches: [] },
      { type: 'image', params: { action: 'exists', image: PICTURE, timeout: '0', output: '_botreamCondition4' } },
      { type: 'if', params: { type: 'boolean', value: '$_botreamCondition4$', is: 'false' }, body: [], branches: [] },
      { type: 'image', params: { action: 'exists', image: PICTURE, timeout: '4', output: '_botreamCondition5' } },
      { type: 'if', params: { type: 'boolean', value: '$_botreamCondition5$', is: 'true' }, body: [], branches: [] },
    ]);
    expect(validateCommands(sent)).toEqual([]);
    expect(sent[0]!.line).toBe(commands[0]!.line); // logs point at the condition's line
  });

  it('nests an elseif with a screen condition into else, so it is only checked when needed', () => {
    const { commands } = parseDsl(
      [
        'if --condition:$a$ = 1',
        '    log --message:one',
        'elseif --type:elementexists --dompath:#ok',
        '    log --message:ok',
        'elseif --condition:$a$ = 2',
        '    log --message:two',
        'else',
        '    log --message:other',
        'endif',
      ].join('\n'),
    );
    const sent = withScreenConditionCommands(commands);
    expect(plain(sent)).toEqual([
      {
        type: 'if',
        params: { condition: '$a$ = 1' },
        body: [{ type: 'log', params: { message: 'one' } }],
        branches: [
          {
            type: 'else',
            params: {},
            body: [
              { type: 'wait', params: { type: 'element', dompath: '#ok', timeout: '0.1', output: '_botreamCondition1' } },
              {
                type: 'if',
                params: { type: 'boolean', value: '$_botreamCondition1$', is: 'true' },
                body: [{ type: 'log', params: { message: 'ok' } }],
                branches: [
                  { type: 'elseif', params: { condition: '$a$ = 2' }, body: [{ type: 'log', params: { message: 'two' } }] },
                  { type: 'else', params: {}, body: [{ type: 'log', params: { message: 'other' } }] },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(validateCommands(sent)).toEqual([]);
    // Nothing to do without screen conditions.
    const { commands: classic } = parseDsl('if --condition:$a$\n    log --message:x\nendif');
    expect(plain(withScreenConditionCommands(classic))).toEqual(plain(classic));
  });

  it('refuses only what older agents cannot run: a picture that must disappear within a time', () => {
    const { commands } = parseDsl(
      [
        'loop --type:range --from:1 --to:2',
        `    if --type:imageexists --image:${PICTURE}`,
        `    elseif --type:imagenotexists --image:${PICTURE} --timeout:5`,
        '    endif',
        'endloop',
      ].join('\n'),
    );
    expect(screenConditionNeedingNewAgent(commands)).toBe('elseif --type:imagenotexists with --timeout on line 3');
    const { commands: fine } = parseDsl(`if --type:imagenotexists --image:${PICTURE} --timeout:0\nendif`);
    expect(screenConditionNeedingNewAgent(fine)).toBeNull();
  });
});
