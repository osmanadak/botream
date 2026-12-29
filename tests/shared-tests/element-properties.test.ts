import { describe, expect, it } from 'vitest';
import {
  applyHealedProperties,
  desktopFallbackLocators,
  desktopPropertiesToLocator,
  elementObjectType,
  formatDesktopLocator,
  formatElementProperties,
  parseDsl,
  parseElementProperties,
  serializeDsl,
  validateCommands,
  webFallbackSelectors,
  webPropertiesToXPath,
  wildcardCondition,
  withFallbackLocators,
  type ElementProperty,
} from '@botream/shared';

const p = (name: string, value: string, use = true): ElementProperty => ({ name, value, use });

describe('object properties', () => {
  it('round-trips the --properties param in table order', () => {
    const properties = [p('tag', 'input'), p('class', 'a b', false), p('id', 'email'), p('index', '1', false)];
    const text = formatElementProperties(properties)!;
    expect(text).toBe('{"match": {"tag": "input", "id": "email"}, "other": {"class": "a b", "index": "1"}}');
    expect(parseElementProperties('web', text).map((property) => property.name)).toEqual(['tag', 'id', 'class', 'index']);
    expect(parseElementProperties('web', 'not json')).toEqual([]);
  });

  it('keeps operators that differ from the implied one under "ops"', () => {
    const properties: ElementProperty[] = [p('tag', 'span'), { ...p('text', 'Total'), op: 'contains' }, { ...p('class', 'disabled'), op: 'notequal' }, { ...p('id', 'a*'), op: 'equals' }, { ...p('name', 'x'), op: 'equals' }];
    const text = formatElementProperties(properties)!;
    expect(text).toBe('{"match": {"tag": "span", "text": "Total", "class": "disabled", "id": "a*", "name": "x"}, "other": {}, "ops": {"text": "contains", "class": "notequal", "id": "equals"}}');
    const parsed = parseElementProperties('web', text);
    expect(parsed.find((property) => property.name === 'text')!.op).toBe('contains');
    expect(parsed.find((property) => property.name === 'name')!.op).toBeUndefined();
    // Positions take no operator.
    expect(parseElementProperties('web', '{"match": {"path": "/html/body"}, "other": {}, "ops": {"path": "contains"}}')[0]!.op).toBeUndefined();
  });

  it('compiles each operator', () => {
    expect(
      webPropertiesToXPath([
        p('tag', 'span'),
        { ...p('text', 'Total'), op: 'contains' },
        { ...p('class', 'disabled'), op: 'notequal' },
        { ...p('id', 'a*'), op: 'equals' },
        { ...p('title', 'Inv'), op: 'startswith' },
        { ...p('href', '.pdf'), op: 'endswith' },
      ]),
    ).toBe(
      '//span[contains(normalize-space(.), "Total") and not(@class="disabled") and @id="a*" and starts-with(@title, "Inv") and substring(@href, string-length(@href) - 3)=".pdf"]',
    );
    // A tag compared other than by Equals is a condition, not the step.
    expect(webPropertiesToXPath([{ ...p('tag', 'h'), op: 'startswith' }, p('id', 'x')])).toBe('//*[starts-with(local-name(), "h") and @id="x"]');
    expect(desktopPropertiesToLocator([{ ...p('name', 'Save'), op: 'contains' }])).toEqual({ by: 'xpath', target: '//*[contains(@Name, "Save")]' });
  });

  it('never builds a fallback from a Not equal to value', () => {
    const fallbacks = webFallbackSelectors([p('tag', 'button'), { ...p('id', 'old'), op: 'notequal' }, { ...p('text', 'Sav'), op: 'startswith' }]);
    expect(fallbacks.some((selector) => selector === '//button[@id="old"]')).toBe(false);
    expect(fallbacks).toContain('//button[starts-with(normalize-space(.), "Sav")]');
  });

  it('tells the object type', () => {
    expect(elementObjectType('web', [p('tag', 'input'), p('type', 'checkbox')])).toBe('Check box');
    expect(elementObjectType('web', [p('tag', 'select')])).toBe('Drop-down list');
    expect(elementObjectType('desktop', [p('controltype', 'Edit')])).toBe('Text box');
    expect(elementObjectType('desktop', [p('name', 'x')])).toBeUndefined();
  });

  it('compiles checked web properties into one XPath', () => {
    expect(webPropertiesToXPath([p('tag', 'input'), p('id', 'email'), p('class', 'x', false)])).toBe('//input[@id="email"]');
    expect(webPropertiesToXPath([p('tag', 'button'), p('text', '  Save   order '), p('class', 'btn primary')])).toBe(
      '//button[normalize-space(.)="Save order" and contains(concat(" ", normalize-space(@class), " "), " btn ") and contains(concat(" ", normalize-space(@class), " "), " primary ")]',
    );
    expect(webPropertiesToXPath([p('tag', 'a'), p('text', 'Open'), p('index', '2')])).toBe('(//a[normalize-space(.)="Open"])[2]');
    expect(webPropertiesToXPath([p('path', '/html/body/div[2]/input'), p('name', 'q')])).toBe('/html/body/div[2]/input[@name="q"]');
    expect(webPropertiesToXPath([p('tag', 'a', false)])).toBeNull();
  });

  it('turns * into starts-with, contains and ends-with', () => {
    expect(wildcardCondition('@id', 'row-*')).toBe('starts-with(@id, "row-")');
    expect(wildcardCondition('@id', '*total*')).toBe('contains(@id, "total")');
    expect(wildcardCondition('@id', '*.pdf')).toBe('substring(@id, string-length(@id) - 3)=".pdf"');
  });

  it('builds the desktop locator: a direct lookup when it can, else an XPath', () => {
    expect(desktopPropertiesToLocator([p('controltype', 'Button', false), p('automationid', 'btnOk')])).toEqual({ by: 'automationid', target: 'btnOk' });
    expect(desktopPropertiesToLocator([p('controltype', 'Button'), p('name', 'OK')])).toEqual({ by: 'xpath', target: '//Button[@Name="OK"]' });
    expect(desktopPropertiesToLocator([p('controltype', 'ListItem'), p('name', 'Invoice*'), p('index', '3')])).toEqual({
      by: 'xpath',
      target: '(//ListItem[starts-with(@Name, "Invoice")])[3]',
    });
  });

  it('keeps the table in the DSL and accepts it on web and desktop commands', () => {
    const source = [
      'set --name:win --type:window --title:x',
      'capture --action:click --dompath://input[@id="email"] --properties:{"match": {"tag": "input", "id": "email"}, "other": {"class": "a b"}} --image:3f1c',
      'desktop --action:click --window:$win$ --by:automationid --target:ok --properties:{"match": {"automationid": "ok"}, "other": {}}',
    ].join('\n');
    const { commands, diagnostics } = parseDsl(source);
    expect(diagnostics).toEqual([]);
    expect(validateCommands(commands)).toEqual([]);
    expect(serializeDsl(commands)).toBe(source);
  });
});

describe('fallback locators', () => {
  it('derives other ways to find a web element from the whole table, stable ones only', () => {
    const table = [p('tag', 'button'), p('id', 'btnSave'), p('text', 'Save', false), p('data-testid', 'save-btn', false), p('class', 'btn', false), p('index', '2')];
    expect(webFallbackSelectors(table, '(//button[@id="btnSave"])[2]')).toEqual([
      '//button[@id="btnSave"]', // the checked properties without the index
      '//button[@data-testid="save-btn"]',
      '//button[normalize-space(.)="Save"]',
    ]);
    // Generated ids and empty values are no use later; the primary is never repeated.
    expect(webFallbackSelectors([p('tag', 'input'), p('id', 'ext-gen1234'), p('name', '', false), p('placeholder', 'E-mail', false)], '//input[@placeholder="E-mail"]')).toEqual([
      '//input[@id="ext-gen1234"]',
    ]);
    expect(webFallbackSelectors([], null)).toEqual([]);
  });

  it('keeps the position among the other checked properties when the DOM path is checked', () => {
    const table = [p('tag', 'a'), p('text', 'Open'), p('path', '/html/body/ul/li[2]/a'), p('index', '2', false)];
    // The tag is already the path's last step.
    expect(webPropertiesToXPath(table)).toBe('/html/body/ul/li[2]/a[normalize-space(.)="Open"]');
    expect(webFallbackSelectors(table, webPropertiesToXPath(table))).toEqual(['(//a[normalize-space(.)="Open"])[2]', '//a[normalize-space(.)="Open"]']);
  });

  it('starts from the XPath before the DOM path, and falls back to it alone', () => {
    const table = [p('tag', 'input'), p('name', 'q'), p('xpath', '//*[@id="search"]'), p('path', '/html/body/form/input[2]', false), p('index', '1', false)];
    // The tag goes into a one-step XPath.
    expect(webPropertiesToXPath(table)).toBe('//input[@id="search"][@name="q"]');
    expect(webFallbackSelectors(table, webPropertiesToXPath(table))).toEqual(['//input[@name="q"]', '//*[@id="search"]']);
    // Both checked: the XPath wins.
    expect(webPropertiesToXPath([p('xpath', '//input[@name="q"]'), p('path', '/html/body/form/input[2]')])).toBe('//input[@name="q"]');
    // An XPath through an ancestor keeps its `*` and takes the tag as a condition.
    expect(webPropertiesToXPath([p('tag', 'span'), p('xpath', '//*[@id="row"]/td[2]/span')])).toBe('//*[@id="row"]/td[2]/span');
    expect(webPropertiesToXPath([p('tag', 'span'), p('xpath', '//*[@id="row"]/td[2]')])).toBe('//*[@id="row"]/td[2][local-name()="span"]');
    // A position from the root is no fallback.
    expect(webFallbackSelectors([p('tag', 'b'), p('xpath', '/html/body/b'), p('path', '/html/body/b', false)], '/html/body/b')).toEqual(['//b']);
    // Positions take no operator.
    expect(parseElementProperties('web', '{"match": {"xpath": "//a"}, "other": {}, "ops": {"xpath": "contains"}}')[0]!.op).toBeUndefined();
  });

  it('derives desktop locators with and without the control type', () => {
    const table = [p('controltype', 'Button'), p('automationid', 'btnOk'), p('name', 'OK', false), p('classname', 'Button', false)];
    expect(desktopFallbackLocators(table, { by: 'xpath', target: '//Button[@AutomationId="btnOk"]' })).toEqual([
      { by: 'automationid', target: 'btnOk' },
      { by: 'xpath', target: '//Button[@Name="OK"]' },
      { by: 'name', target: 'OK' },
      { by: 'xpath', target: '//Button[@ClassName="Button"]' },
      { by: 'classname', target: 'Button' },
    ]);
    expect(formatDesktopLocator({ by: 'name', target: 'OK' })).toBe('name=OK');
    expect(formatDesktopLocator({ by: 'xpath', target: '//Button' })).toBe('//Button');
  });

  it('completes --fallback for dispatch and leaves the stored task alone', () => {
    const { commands } = parseDsl(
      [
        'set --name:win --type:window --title:x',
        'capture --action:click --dompath:#btnSave --fallback:"//button[.=`"Save`"]" --properties:{"match": {"tag": "button", "id": "btnSave"}, "other": {"data-testid": "save-btn"}}',
        'if --condition:true',
        '    desktop --action:click --window:$win$ --by:automationid --target:ok --properties:{"match": {"controltype": "Button", "automationid": "ok"}, "other": {"name": "OK"}}',
        '    wait --type:desktopelement --window:$win$ --by:name --target:Done --properties:{"match": {"name": "Done"}, "other": {"automationid": "lblDone"}}',
        'endif',
        'capture --action:click --dompath:#plain',
      ].join('\n'),
    );
    const sent = withFallbackLocators(commands);
    expect(sent[1]!.params.fallback).toBe('//button[.="Save"] || //button[@id="btnSave"] || //button[@data-testid="save-btn"]');
    // automationid=ok is the primary locator itself, so it is not repeated.
    expect(sent[2]!.body![0]!.params.fallback).toBe('//Button[@AutomationId="ok"] || //Button[@Name="OK"] || name=OK');
    expect(sent[2]!.body![1]!.params.fallback).toBe('automationid=lblDone');
    expect(sent[3]!.params.fallback).toBeUndefined();
    expect(commands[1]!.params.fallback).toBe('//button[.="Save"]'); // the original tree is untouched
    expect(validateCommands(commands)).toEqual([]);
  });

  it('accepts anchors on web and desktop element commands', () => {
    const { commands, diagnostics } = parseDsl(
      [
        'set --name:win --type:window --title:x',
        'capture --action:settext --dompath:input.f --value:42 --anchor:"//label[.=`"Amount`"]" --anchorposition:right',
        'desktop --action:click --window:$win$ --by:classname --target:Edit --anchor:name=Amount --anchorposition:below',
        'desktop --action:click --window:$win$ --by:classname --target:Edit --anchor:name=Amount --anchorposition:under',
      ].join('\n'),
    );
    expect(diagnostics).toEqual([]);
    const problems = validateCommands(commands);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.message).toContain('anchorposition');
  });
});

describe('self-healing suggestions', () => {
  it('puts the values of the element used into the table and keeps the choice where it can', () => {
    const table = [p('tag', 'button'), p('id', 'btnSave'), p('text', 'Save', false), p('class', 'btn', false), p('path', '/html/body/button[1]', false), p('index', '2')];
    const healed = applyHealedProperties('web', table, { tag: 'button', id: 'btnSaveOrder', text: 'Save order', 'aria-label': 'Save' }, '/html/body/button[2]');
    expect(healed).toEqual([
      p('tag', 'button'),
      p('id', 'btnSaveOrder'),
      p('text', 'Save order', false),
      p('aria-label', 'Save', false),
      p('path', '/html/body/button[2]', false),
      p('index', '2', false),
    ]);
    expect(webPropertiesToXPath(healed)).toBe('//button[@id="btnSaveOrder"]');
  });

  it('falls back to the DOM path or the control type and a name when nothing identifying is left', () => {
    const web = applyHealedProperties('web', [p('tag', 'a'), p('id', 'old')], { tag: 'a', text: 'Next' }, '/html/body/a[3]');
    expect(webPropertiesToXPath(web)).toBe('/html/body/a[3]');

    const desktop = applyHealedProperties('desktop', [p('controltype', 'Button'), p('automationid', 'btnOk')], { controltype: 'Button', name: 'OK', classname: 'Button' }, '(//Button)[4]');
    expect(desktop).toEqual([p('controltype', 'Button'), p('name', 'OK'), p('classname', 'Button', false)]);
    expect(desktopPropertiesToLocator(desktop)).toEqual({ by: 'xpath', target: '//Button[@Name="OK"]' });
  });
});
