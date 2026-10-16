import { beforeEach, describe, expect, it } from 'vitest';
import { webFallbackSelectors, webPropertiesToXPath, type ElementProperty } from '../../packages/shared/src/dsl/element-properties';
import { buildProperties } from '../../extension/src/content/properties';

function page(html: string): void {
  document.body.innerHTML = html;
}

function $(selector: string): Element {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`No element for ${selector}`);
  return element;
}

function find(properties: ElementProperty[]): Element[] {
  const xpath = webPropertiesToXPath(properties);
  if (!xpath) return [];
  const result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  return Array.from({ length: result.snapshotLength }, (_, index) => result.snapshotItem(index) as Element);
}

const used = (properties: ElementProperty[]) => properties.filter((property) => property.use).map((property) => property.name);

beforeEach(() => page(''));

describe('buildProperties', () => {
  it('lists the properties and checks tag plus a stable id', () => {
    page('<form><input id="email" name="email" type="text" class="form-control wide" placeholder="E-mail"></form>');
    const properties = buildProperties($('input'));
    expect(properties.map((property) => property.name)).toEqual(['tag', 'id', 'name', 'type', 'class', 'placeholder', 'xpath', 'path', 'index']);
    expect(used(properties)).toEqual(['tag', 'id', 'name', 'type', 'xpath']);
    expect(find(properties)).toEqual([$('input')]);
  });

  it('uses the text of buttons and adds more until only the clicked one matches', () => {
    page('<div><button class="btn">Cancel</button><button class="btn primary">Save</button><button class="btn">Save</button></div>');
    const target = document.querySelectorAll('button')[1]!;
    const properties = buildProperties(target);
    expect(used(properties)).toEqual(['tag', 'text', 'class', 'path']);
    // No XPath from // finds it alone (two buttons say Save): no XPath row, the DOM path instead.
    expect(properties.some((property) => property.name === 'xpath')).toBe(false);
    expect(find(properties)).toEqual([target]);
  });

  it('falls back to the index among equal elements', () => {
    page('<ul><li><a href="#">Open</a></li><li><a href="#">Open</a></li></ul>');
    const target = document.querySelectorAll('a')[1]!;
    const properties = buildProperties(target);
    // The DOM path finds it; the index stays as the position among the equal links (for the fallbacks).
    expect(used(properties)).toEqual(['tag', 'text', 'href', 'path']);
    expect(properties.find((property) => property.name === 'index')).toEqual({ name: 'index', value: '2', use: false });
    expect(webFallbackSelectors(properties)[0]).toBe('(//a[normalize-space(.)="Open" and @href="#"])[2]');
    expect(find(properties)).toEqual([target]);
  });

  it('lists the XPath before the DOM path and checks it instead', () => {
    page('<main><div><div><input name="q" class="x"></div></div></main>');
    const properties = buildProperties($('input'));
    expect(properties.find((property) => property.name === 'xpath')).toEqual({ name: 'xpath', value: '//input[@name="q"]', use: true });
    expect(properties.find((property) => property.name === 'path')).toEqual({ name: 'path', value: '/html/body/main/div/div/input', use: false });
    expect(webPropertiesToXPath(properties)).toBe('//input[@name="q"][@name="q"]');
    expect(find(properties)).toEqual([$('input')]);
    // The page layout changes: the XPath still finds the field, the DOM path no longer does.
    page('<main><section><input name="q" class="x"></section></main>');
    expect(find(properties)).toEqual([$('input')]);
  });

  it('matches wildcards and edited values', () => {
    page('<a href="/invoices/2026/17">Invoice 17 (paid)</a><a href="/orders/3">Order 3</a>');
    const properties: ElementProperty[] = [
      { name: 'tag', value: 'a', use: true },
      { name: 'text', value: 'Invoice*paid)', use: true },
      { name: 'href', value: '/invoices/*', use: true },
    ];
    expect(find(properties)).toEqual([$('a')]);
    expect(find([{ name: 'tag', value: 'a', use: true }, { name: 'text', value: '*3', use: true }])).toEqual([document.querySelectorAll('a')[1]]);
  });
});
