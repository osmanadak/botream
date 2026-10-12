import { beforeEach, describe, expect, it } from 'vitest';
import { extractInPage } from '../../extension/src/content/extract';

const CARDS = `
  <div id="results"><ul>
    <li><div class="card"><h3>Lamp</h3><span class="price">12.50</span><a href="/items/lamp">Details</a><img src="/img/lamp.png"></div></li>
    <li><div class="card"><h3> Desk
      chair </h3><a href="/items/chair"><span>Details</span></a></div></li>
    <li><div class="card"><h3>Shelf</h3><span class="price">40.00</span><input value="3"></div></li>
  </ul></div>
  <div class="card"><h3>Sidebar ad</h3></div>`;

beforeEach(() => {
  document.body.innerHTML = CARDS;
});

describe('extractInPage', () => {
  it('reads every item matching an XPath, one cell per column, missing values empty', () => {
    const result = extractInPage({
      item: "//div[@id='results']/ul/li/div",
      columns: [
        { name: 'Title', path: './h3', read: 'text' },
        { name: 'Price', path: 'span.price', read: 'text' },
        { name: 'Link', path: './/a', read: 'href' },
        { name: 'Picture', path: './img', read: 'src' },
      ],
      maxRows: 0,
    });
    expect(result.count).toBe(3);
    expect(result.rows).toEqual([
      ['Lamp', '12.50', 'http://localhost:3000/items/lamp', 'http://localhost:3000/img/lamp.png'],
      ['Desk chair', '', 'http://localhost:3000/items/chair', ''],
      ['Shelf', '40.00', '', ''],
    ]);
  });

  it('reads the item itself, attributes, values, html, the link around a clicked text and attribute nodes', () => {
    const result = extractInPage({
      item: 'li > div.card',
      columns: [
        { name: 'Card', path: '.', read: 'class' },
        { name: 'Amount', path: 'input', read: 'value' },
        { name: 'Heading', path: 'h3', read: 'html' },
        { name: 'DetailsLink', path: './/a/span', read: 'href' },
        { name: 'Raw', path: './a/@href', read: 'text' },
      ],
      maxRows: 0,
    });
    expect(result.rows.map((row) => row[0])).toEqual(['card', 'card', 'card']);
    expect(result.rows[2]![1]).toBe('3');
    expect(result.rows[0]![2]).toBe('Lamp');
    expect(result.rows[1]![3]).toBe('http://localhost:3000/items/chair');
    expect(result.rows[0]![4]).toBe('/items/lamp');
  });

  it('counts all items but returns only the first rows asked for', () => {
    const result = extractInPage({ item: '.card', columns: [{ name: 'Title', path: 'h3', read: 'text' }], maxRows: 2 });
    expect(result.count).toBe(4);
    expect(result.rows).toEqual([['Lamp'], ['Desk chair']]);
  });

  it('reports a selector that is not valid instead of throwing', () => {
    expect(extractInPage({ item: '//div[', columns: [], maxRows: 5 }).error).toMatch(/Not a valid selector/);
    // A broken column path is an empty cell.
    expect(extractInPage({ item: '.card', columns: [{ name: 'X', path: './/[', read: 'text' }], maxRows: 1 }).rows).toEqual([['']]);
  });
});
