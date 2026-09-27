import { beforeEach, describe, expect, it } from 'vitest';
import { buildCandidates, buildDomXPath, buildSelectors, cssEscape, looksGenerated, normalizeTarget, xpathLiteral } from '../../extension/src/content/selectors';

function page(html: string): void {
  document.body.innerHTML = html;
}

function $(selector: string): Element {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`No element for ${selector}`);
  return element;
}

/** Both selectors must find exactly the element they were made for. */
function expectToFind(element: Element): ReturnType<typeof buildSelectors> {
  const selectors = buildSelectors(element);
  expect([...document.querySelectorAll(selectors.css)]).toEqual([element]);
  const found = document.evaluate(selectors.xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  expect(found.snapshotLength).toBe(1);
  expect(found.snapshotItem(0)).toBe(element);
  return selectors;
}

beforeEach(() => page(''));

describe('buildSelectors', () => {
  it('prefers a stable id', () => {
    page('<form><input id="email" name="email"></form>');
    expect(expectToFind($('input'))).toEqual({ selector: '#email', css: '#email', xpath: '//*[@id="email"]' });
  });

  it('skips generated ids and uses identifying attributes', () => {
    page('<input id=":r12:" name="first"><input id="field-83621" data-testid="last-name">');
    expect(expectToFind($('[name="first"]')).selector).toBe('input[name="first"]');
    expect(expectToFind($('[data-testid]')).selector).toBe('input[data-testid="last-name"]');
  });

  it('uses the text of buttons and links when attributes do not help', () => {
    page('<div><button class="btn">Cancel</button><button class="btn">Save order</button></div>');
    const selectors = expectToFind($('button:nth-of-type(2)'));
    expect(selectors.xpath).toBe('//button[normalize-space()="Save order"]');
    expect(selectors.selector).toBe(selectors.xpath);
  });

  it('falls back to a short path from the nearest stable id', () => {
    page('<table id="orders"><tr><td>1</td><td>A</td></tr><tr><td>2</td><td>A</td></tr></table>');
    const cell = document.querySelectorAll('td')[3]!;
    const selectors = expectToFind(cell);
    expect(selectors.xpath).toBe('//*[@id="orders"]/tbody/tr[2]/td[2]');
    expect(selectors.css).toBe('tr:nth-of-type(2) > td:nth-of-type(2)'); // shortest unique suffix
  });

  it('builds an absolute path when there is nothing to hold on to', () => {
    page('<div><p>x</p><p>x</p></div><div><p>x</p><p>x</p></div>');
    const selectors = expectToFind(document.querySelectorAll('p')[3]!);
    expect(selectors.xpath).toBe('/html/body/div[2]/p[2]');
  });

  it('handles quotes in text and attribute values', () => {
    page(`<button>Say "hi" it's fine</button><input placeholder='The "best" one'>`);
    expectToFind($('button'));
    expect(expectToFind($('input')).css).toBe('input[placeholder="The \\"best\\" one"]');
  });
});

describe('helpers', () => {
  it.each([
    [':r1:', true],
    ['item-104233', true],
    ['Button_root__3xK9a', true],
    ['ember123', true],
    ['3f2a9c1e-77aa', true],
    ['email', false],
    ['submit-button', false],
    ['main-nav', false],
  ])('looksGenerated(%s) = %s', (value, expected) => {
    expect(looksGenerated(value)).toBe(expected);
  });

  it('escapes CSS identifiers', () => {
    expect(cssEscape('1st')).toBe('\\31 st');
    expect(cssEscape('a.b')).toBe('a\\.b');
  });

  it('writes XPath literals for any quotes', () => {
    expect(xpathLiteral('plain')).toBe('"plain"');
    expect(xpathLiteral('say "hi"')).toBe(`'say "hi"'`);
    expect(xpathLiteral(`it's "x"`)).toBe(`concat("it's ", '"', "x", '"', "")`);
  });

  it('moves from SVG icons to the surrounding HTML element', () => {
    page('<button id="close"><svg><path d="M0 0"></path></svg></button>');
    expect(normalizeTarget($('path'))).toBe($('button'));
  });
});

describe('buildCandidates', () => {
  it('offers every selector, recommended first, always with the DOM XPath', () => {
    page('<main><form><input name="q" placeholder="Search" class="field"><input id="email" name="email" class="field"></form></main>');
    const element = $('#email');
    const candidates = buildCandidates(element, buildSelectors(element).selector);

    expect(candidates[0]).toEqual({ kind: 'id', label: 'Id (CSS)', selector: '#email', unique: true });
    expect(candidates.map((candidate) => candidate.selector)).toEqual([
      '#email',
      '//*[@id="email"]',
      'input[name="email"]',
      'input.field',
      '/html/body/main/form/input[2]',
    ]);
    expect(candidates.find((candidate) => candidate.selector === 'input.field')?.unique).toBe(false);
    expect(candidates.at(-1)).toEqual({ kind: 'domxpath', label: 'DOM XPath', selector: '/html/body/main/form/input[2]', unique: true });
  });

  it('builds a DOM XPath with positions among same-tag siblings', () => {
    page('<div><p>a</p></div><div><span>x</span><p>b</p><p>c</p></div>');
    const element = $('div:nth-of-type(2) p:nth-of-type(2)');
    const xpath = buildDomXPath(element);
    expect(xpath).toBe('/html/body/div[2]/p[2]');
    expect(document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue).toBe(element);
  });
});
