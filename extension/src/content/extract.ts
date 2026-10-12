/**
 * The Extract data wizard's live preview in the user's browser: how many items a selector finds
 * and the first rows. The service worker runs {@link extractInPage} in the tab with
 * chrome.scripting.executeScript, which sends the function's source, so it must not use anything
 * from outside its body. It reads like WebExtractScript.Source in the agent, which runs the task.
 */

export interface ExtractColumnArgs {
  name: string;
  path: string;
  read: string;
}

export interface ExtractArgs {
  /** Selector of every item: XPath (starts with / or () or CSS. */
  item: string;
  columns: ExtractColumnArgs[];
  /** Rows to read; 0 reads every item. */
  maxRows: number;
}

export interface ExtractPageResult {
  count: number;
  rows: string[][];
  /** Set when the item selector itself is not valid. */
  error?: string;
}

export function extractInPage(args: ExtractArgs): ExtractPageResult {
  const clean = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();
  const items: Element[] = [];
  const selector = args.item.trim();
  try {
    if (selector.startsWith('/') || selector.startsWith('(')) {
      const found = document.evaluate(selector, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      for (let index = 0; index < found.snapshotLength; index++) {
        const node = found.snapshotItem(index);
        if (node instanceof Element) items.push(node);
      }
    } else {
      items.push(...Array.from(document.querySelectorAll(selector)));
    }
  } catch (error) {
    return { count: 0, rows: [], error: `Not a valid selector: ${selector} (${error instanceof Error ? error.message : String(error)})` };
  }

  const find = (item: Element, path: string): Node | null => {
    const relative = (path ?? '').trim();
    if (relative === '' || relative === '.') return item;
    try {
      if (relative.startsWith('.') || relative.startsWith('/') || relative.startsWith('(')) {
        return document.evaluate(relative, item, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      }
      return item.querySelector(relative);
    } catch {
      return null;
    }
  };
  const link = (element: Element, name: 'href' | 'src', near: string): string => {
    const own = (element as unknown as Record<string, unknown>)[name];
    if (typeof own === 'string' && own !== '') return own;
    const attribute = element.getAttribute(name);
    if (attribute) return attribute;
    const other = element.closest(near) ?? element.querySelector(near);
    if (!other) return '';
    const value = (other as unknown as Record<string, unknown>)[name];
    return typeof value === 'string' && value !== '' ? value : (other.getAttribute(name) ?? '');
  };
  const read = (node: Node | null, mode: string): string => {
    if (!node) return '';
    if (!(node instanceof Element)) return clean(node.nodeValue ?? node.textContent);
    const how = (mode || 'text').trim();
    switch (how.toLowerCase()) {
      case 'text':
        return clean((node as HTMLElement).innerText ?? node.textContent);
      case 'value': {
        const value = (node as HTMLInputElement).value;
        return value !== undefined && value !== null ? String(value) : clean(node.textContent);
      }
      case 'href':
        return link(node, 'href', 'a[href]');
      case 'src':
        return link(node, 'src', 'img[src]');
      case 'html':
        return node.innerHTML;
      default:
        return node.getAttribute(how) ?? '';
    }
  };

  const max = args.maxRows > 0 ? Math.min(args.maxRows, items.length) : items.length;
  const rows = items.slice(0, max).map((item) => args.columns.map((column) => read(find(item, column.path), column.read)));
  return { count: items.length, rows };
}
