import { describe, expect, it } from 'vitest';
import {
  desktopPropertiesToLocator,
  formatElementProperties,
  parseDsl,
  parseElementProperties,
  serializeDsl,
  validateCommands,
  webPropertiesToXPath,
  wildcardCondition,
  type ElementProperty,
} from '@task1/shared';

const p = (name: string, value: string, use = true): ElementProperty => ({ name, value, use });

describe('object properties', () => {
  it('round-trips the --properties param in table order', () => {
    const properties = [p('tag', 'input'), p('class', 'a b', false), p('id', 'email'), p('index', '1', false)];
    const text = formatElementProperties(properties)!;
    expect(text).toBe('{"match": {"tag": "input", "id": "email"}, "other": {"class": "a b", "index": "1"}}');
    expect(parseElementProperties('web', text).map((property) => property.name)).toEqual(['tag', 'id', 'class', 'index']);
    expect(parseElementProperties('web', 'not json')).toEqual([]);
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
