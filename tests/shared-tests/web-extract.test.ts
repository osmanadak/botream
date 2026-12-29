import { describe, expect, it } from 'vitest';
import {
  collectVariables,
  columnFromCapture,
  getCommandParams,
  generalizeItemXPath,
  itemSelectorOptions,
  nextButtonSelector,
  parseDsl,
  parseExtractColumns,
  relativeColumnPath,
  serializeDsl,
  serializeExtractColumns,
  suggestColumnName,
  suggestReadMode,
  summarizeCommand,
  validateCommands,
  variableParts,
  webExtractNeedingNewAgent,
  withCanonicalLineNumbers,
  type CapturedExtractElement,
  type Command,
} from '@botream/shared';
import { sequentialIds, shape } from './helpers.js';

const parse = (source: string): Command[] => parseDsl(source, { createId: sequentialIds() }).commands;
const problems = (source: string) => validateCommands(parse(source)).map((diagnostic) => `${diagnostic.code}${diagnostic.param ? `:${diagnostic.param}` : ''}`);

const COLUMNS = `[{"name":"Title","path":".//h3","read":"text"},{"name":"Price","path":".//span[@class='price']","read":"text"},{"name":"Link","path":".//a","read":"href"}]`;
const EXTRACT = `capture --action:extract --dompath:"//div[@id='results']/ul/li/div" --columns:${COLUMNS} --next:"//a[normalize-space()='Next']" --maxpages:5 --output:products`;

describe('capture --action:extract: definition and validation', () => {
  it('is valid, survives a round trip and types its output as a datatable with the columns', () => {
    expect(problems(EXTRACT)).toEqual([]);
    const commands = parse(EXTRACT);
    expect(commands[0]!.params.columns).toBe(COLUMNS);
    const again = parse(serializeDsl(commands));
    expect(shape(again)).toEqual(shape(commands));

    const source = [EXTRACT, 'loop --type:datatable --table:$products$ --variable:row', '    log --message:"$row.Title$ costs $row.Price$"', 'endloop'].join('\n');
    expect(problems(source)).toEqual([]);
    const variables = Object.fromEntries(collectVariables(parse(source)).map((variable) => [variable.name, variable]));
    expect(variables.products?.type).toBe('datatable');
    expect(variableParts(variables.products!)).toEqual({ shape: 'table', keys: ['Title', 'Price', 'Link'] });
    expect(variableParts(variables.row!).keys).toEqual(['Title', 'Price', 'Link']);
  });

  it('needs --dompath, --columns and --output; --next, --maxpages and --maxrows are optional', () => {
    expect(problems('capture --action:extract')).toEqual(['missing-param:dompath', 'missing-param:columns', 'missing-param:output']);
    expect(problems(`capture --action:extract --dompath:li --columns:[{"name":"A"}] --maxrows:20 --output:t`)).toEqual([]);
    expect(problems(`capture --action:extract --dompath:li --columns:[{"name":"A"}] --maxpages:many --output:t`)).toEqual(['invalid-value:maxpages']);
  });

  it('does not take the one-element settings (object properties, anchor, fallback, retry)', () => {
    const names = getCommandParams('capture', 'extract').map((param) => param.name);
    expect(names).toEqual(expect.arrayContaining(['dompath', 'frame', 'browser', 'window', 'timeout', 'columns', 'next', 'maxpages', 'maxrows', 'output']));
    for (const excluded of ['properties', 'image', 'anchor', 'anchorposition', 'fallback', 'retry', 'retryinterval']) expect(names).not.toContain(excluded);
    // Other actions keep them.
    expect(getCommandParams('capture', 'click').map((param) => param.name)).toEqual(expect.arrayContaining(['properties', 'anchor', 'fallback', 'retry']));
    expect(problems(`capture --action:extract --dompath:li --columns:[{"name":"A"}] --anchor:h1 --output:t`)).toEqual(['unknown-param:anchor']);
  });

  it('reports columns that are not a list of named columns', () => {
    const check = (columns: string) => problems(`capture --action:extract --dompath:li --columns:${columns} --output:t`);
    expect(check('Title')).toEqual(['invalid-value:columns']);
    expect(check('{"name":"A"}')).toEqual(['invalid-value:columns']);
    expect(check('[]')).toEqual(['invalid-value:columns']);
    expect(check('[{"name":"Unit price"}]')).toEqual(['invalid-value:columns']);
    expect(check('[{"name":"A"},{"name":"a"}]')).toEqual(['invalid-value:columns']);
    expect(check('[{"name":"A","read":"not an attribute"}]')).toEqual(['invalid-value:columns']);
  });

  it('is summarized by its columns and refused to agents without the web-extract capability', () => {
    const [command] = withCanonicalLineNumbers(parse(['log --message:start', EXTRACT].join('\n'))).slice(1);
    expect(summarizeCommand(command!)).toBe('Extract Title, Price, Link from several pages → products');
    expect(webExtractNeedingNewAgent(withCanonicalLineNumbers(parse(['log --message:start', EXTRACT].join('\n'))))).toBe('capture --action:extract on line 2');
    expect(webExtractNeedingNewAgent(parse(['if --type:boolean --left:true', `    ${EXTRACT}`, 'endif'].join('\n')))).toBe('capture --action:extract on line 2');
    expect(webExtractNeedingNewAgent(parse(`${EXTRACT} --disabled:true`))).toBeNull();
    expect(webExtractNeedingNewAgent(parse('capture --action:gettable --dompath:table --output:t'))).toBeNull();
  });
});

describe('extract columns format', () => {
  it('parses columns with defaults and writes them back as compact JSON', () => {
    const { columns, problem } = parseExtractColumns('[{"name":"Title"},{"name":"Link","path":".//a","read":"href"},{"name":"Sku","path":".","read":"data-sku"}]');
    expect(problem).toBeNull();
    expect(columns).toEqual([
      { name: 'Title', path: '.', read: 'text' },
      { name: 'Link', path: './/a', read: 'href' },
      { name: 'Sku', path: '.', read: 'data-sku' },
    ]);
    expect(serializeExtractColumns(columns)).toBe('[{"name":"Title","path":".","read":"text"},{"name":"Link","path":".//a","read":"href"},{"name":"Sku","path":".","read":"data-sku"}]');
    expect(parseExtractColumns(serializeExtractColumns(columns)).columns).toEqual(columns);
  });

  it('keeps what it could read when there is a problem', () => {
    const parsed = parseExtractColumns('[{"name":"Title"},{"name":"Bad name"}]');
    expect(parsed.problem).toMatch(/column 2/);
    expect(parsed.columns.map((column) => column.name)).toEqual(['Title', 'Bad name']);
    expect(parseExtractColumns(undefined).problem).toBe('add at least one column');
  });
});

describe('item selector from two clicked items', () => {
  it('drops the positions where the two paths differ', () => {
    expect(generalizeItemXPath('/html/body/div[2]/ul/li[1]/div', '/html/body/div[2]/ul/li[3]/div')).toBe('/html/body/div[2]/ul/li/div');
    // Rows split over two table bodies.
    expect(generalizeItemXPath('/html/body/table/tbody[1]/tr[2]', '/html/body/table/tbody[2]/tr[1]')).toBe('/html/body/table/tbody/tr');
    expect(generalizeItemXPath('//*[@id="results"]/div[1]', '//*[@id="results"]/div[4]')).toBe('//*[@id="results"]/div');
  });

  it('refuses the same element, different shapes and other XPaths', () => {
    expect(generalizeItemXPath('/html/body/ul/li[2]', '/html/body/ul/li[2]')).toBeNull();
    expect(generalizeItemXPath('/html/body/ul/li[2]', '/html/body/ul/li[2]/a')).toBeNull();
    expect(generalizeItemXPath('/html/body/ul/li[2]', '/html/body/ol/li[2]')).toBeNull();
    expect(generalizeItemXPath('//li[@class="x"]', '//li[@class="y"]')).toBeNull();
    expect(generalizeItemXPath('//*[@id="a"]/li[1]', '//*[@id="b"]/li[2]')).toBeNull();
  });

  const item = (xpath: string, domXPath: string, className?: string): CapturedExtractElement => ({
    xpath,
    tagName: 'div',
    text: 'Product',
    candidates: [{ kind: 'domxpath', selector: domXPath }],
    properties: className ? [{ name: 'class', value: className }] : [],
  });

  it('offers the path from an element with an id, the path from the root and a shared class', () => {
    const result = itemSelectorOptions(
      item('//*[@id="results"]/ul/li[1]/div', '/html/body/main/div[2]/ul/li[1]/div', 'card card--featured css-1x2y3z4'),
      item('//*[@id="results"]/ul/li[3]/div', '/html/body/main/div[2]/ul/li[3]/div', 'card'),
    );
    expect(result.options).toEqual([
      { kind: 'anchored', selector: '//*[@id="results"]/ul/li/div' },
      { kind: 'path', selector: '/html/body/main/div[2]/ul/li/div' },
      { kind: 'class', selector: "//div[contains(concat(' ', normalize-space(@class), ' '), ' card ')]", className: 'card' },
    ]);
    expect(result.pattern).toBe('/html/body/main/div[2]/ul/li/div');
  });

  it('has no options for two clicks that are not items of one list', () => {
    expect(itemSelectorOptions(item('//h1', '/html/body/h1'), item('//p', '/html/body/div/p')).options).toEqual([]);
  });
});

describe('columns from clicked values', () => {
  const pattern = '/html/body/div[2]/ul/li/div';

  it('works out where a value is inside an item, in any item', () => {
    expect(relativeColumnPath(pattern, '/html/body/div[2]/ul/li[1]/div/h3')).toBe('./h3');
    expect(relativeColumnPath(pattern, '/html/body/div[2]/ul/li[5]/div/div[2]/span[1]')).toBe('./div[2]/span[1]');
    expect(relativeColumnPath(pattern, '/html/body/div[2]/ul/li[2]/div')).toBe('.');
    // Outside the items.
    expect(relativeColumnPath(pattern, '/html/body/div[1]/h1')).toBeNull();
    expect(relativeColumnPath(pattern, '/html/body/div[2]/ul')).toBeNull();
  });

  const clicked = (tagName: string, properties: Record<string, string>, text = 'value', dom = '/html/body/div[2]/ul/li[1]/div/span'): CapturedExtractElement => ({
    xpath: '//span',
    tagName,
    text,
    candidates: [{ kind: 'domxpath', selector: dom }],
    properties: Object.entries(properties).map(([name, value]) => ({ name, value })),
  });

  it('names columns after labels, readable classes or what the element is, without repeating a name', () => {
    expect(suggestColumnName(clicked('span', { 'aria-label': 'Unit price' }))).toBe('UnitPrice');
    expect(suggestColumnName(clicked('span', { class: 'product-title sc-AxjAm' }))).toBe('ProductTitle');
    expect(suggestColumnName(clicked('img', {}))).toBe('Image');
    expect(suggestColumnName(clicked('h3', {}), ['Title'])).toBe('Title2');
    expect(suggestColumnName(clicked('span', { 'aria-label': 'Fiyatı göster' }))).toBe('FiyatiGoster');
    expect(suggestColumnName(clicked('span', { class: 'css-1q2w3e' }))).toBe('Text');
  });

  it('reads images by their address, fields by their value and links by their text (address when they have none)', () => {
    expect(suggestReadMode({ tagName: 'img', text: '' })).toBe('src');
    expect(suggestReadMode({ tagName: 'input', text: '' })).toBe('value');
    expect(suggestReadMode({ tagName: 'a', text: 'Lamp' })).toBe('text');
    expect(suggestReadMode({ tagName: 'a', text: '' })).toBe('href');
    expect(suggestReadMode({ tagName: 'span', text: '12.50' })).toBe('text');
  });

  it('finds the Next button by its id, label or text rather than by its position', () => {
    const candidates = [
      { kind: 'csspath', selector: 'nav > a:nth-of-type(3)', unique: true },
      { kind: 'text', selector: '//a[normalize-space()="Next"]', unique: true },
    ];
    expect(nextButtonSelector({ selector: 'nav > a:nth-of-type(3)', candidates })).toBe('//a[normalize-space()="Next"]');
    expect(nextButtonSelector({ selector: 'nav > a:nth-of-type(3)', candidates: [{ ...candidates[1]!, unique: false }] })).toBe('nav > a:nth-of-type(3)');
    expect(nextButtonSelector({ selector: '#next' })).toBe('#next');
  });

  it('makes a column from a click inside an item, and none from a click elsewhere', () => {
    expect(columnFromCapture(pattern, clicked('span', { class: 'price' }), [])).toEqual({ name: 'Price', path: './span', read: 'text' });
    expect(columnFromCapture(pattern, clicked('h1', {}, 'Shop', '/html/body/h1'), [])).toBeNull();
  });
});
