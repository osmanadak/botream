/**
 * A small Markdown reader for the written parts of task documentation: headings, paragraphs,
 * bullet and numbered lists (nested by indentation), fenced code, quotes, rules and the inline
 * marks **bold**, *italic* and `code`. The documentation window renders the blocks as React
 * elements and the PDF report as pdfmake content, so both show the same document (and no HTML
 * from the text is ever interpreted).
 */

export interface MarkdownInline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export interface MarkdownListItem {
  inlines: MarkdownInline[];
  /** A nested list under the item. */
  children: MarkdownList | null;
}

export interface MarkdownList {
  type: 'list';
  ordered: boolean;
  /** First number of an ordered list. */
  start: number;
  items: MarkdownListItem[];
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; inlines: MarkdownInline[] }
  | { type: 'paragraph'; inlines: MarkdownInline[] }
  | MarkdownList
  | { type: 'code'; text: string }
  | { type: 'quote'; inlines: MarkdownInline[] }
  | { type: 'rule' };

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;

/** **bold**, __bold__, *italic*, _italic_ and `code`; anything else is text. */
export function parseInlines(text: string): MarkdownInline[] {
  const result: MarkdownInline[] = [];
  const push = (inline: MarkdownInline) => {
    if (!inline.text) return;
    const last = result.at(-1);
    if (last && !!last.bold === !!inline.bold && !!last.italic === !!inline.italic && !!last.code === !!inline.code) last.text += inline.text;
    else result.push(inline);
  };
  const pattern = /`([^`]+)`|\*\*([^*]+?)\*\*|__([^_]+?)__|\*([^*\s][^*]*?)\*|(?<![A-Za-z0-9])_([^_\s][^_]*?)_(?![A-Za-z0-9])/g;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    push({ text: text.slice(index, match.index) });
    if (match[1] !== undefined) push({ text: match[1], code: true });
    else if (match[2] !== undefined || match[3] !== undefined) {
      // Italic inside bold: **a *b* c**.
      for (const inner of parseInlines(match[2] ?? match[3]!)) push({ ...inner, bold: true });
    } else push({ text: match[4] ?? match[5]!, italic: true });
    index = match.index + match[0].length;
  }
  push({ text: text.slice(index) });
  return result;
}

interface RawItem {
  indent: number;
  ordered: boolean;
  number: number;
  text: string;
}

/** Nests list items by their indentation (two or more spaces deeper than the parent). */
function buildList(items: RawItem[]): MarkdownList {
  const root: MarkdownList = { type: 'list', ordered: items[0]!.ordered, start: items[0]!.number, items: [] };
  const stack: { indent: number; list: MarkdownList }[] = [{ indent: items[0]!.indent, list: root }];
  for (const item of items) {
    while (stack.length > 1 && item.indent < stack.at(-1)!.indent) stack.pop();
    let current = stack.at(-1)!;
    if (item.indent > current.indent + 1 && current.list.items.length > 0) {
      const parent = current.list.items.at(-1)!;
      parent.children = { type: 'list', ordered: item.ordered, start: item.number, items: [] };
      current = { indent: item.indent, list: parent.children };
      stack.push(current);
    }
    current.list.items.push({ inlines: parseInlines(item.text), children: null });
  }
  return root;
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', inlines: parseInlines(paragraph.join(' ')) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      flush();
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) code.push(lines[i++]!);
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', level: Math.min(heading[1]!.length, 4) as 1 | 2 | 3 | 4, inlines: parseInlines(heading[2]!) });
      continue;
    }
    if (RULE.test(line) && paragraph.length === 0) {
      blocks.push({ type: 'rule' });
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      flush();
      const text = [quote[1]!];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1]!)) text.push(QUOTE.exec(lines[++i]!)![1]!);
      blocks.push({ type: 'quote', inlines: parseInlines(text.join(' ')) });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      flush();
      const items: RawItem[] = [];
      let current: RawItem | null = null;
      for (; i < lines.length; i++) {
        const next = lines[i]!;
        const match = LIST_ITEM.exec(next);
        if (match) {
          current = { indent: match[1]!.replace(/\t/g, '    ').length, ordered: /\d/.test(match[2]!), number: Number.parseInt(match[2]!, 10) || 1, text: match[3]! };
          items.push(current);
        } else if (next.trim() && /^\s+/.test(next) && current) {
          // A continuation line of the item.
          current.text += ` ${next.trim()}`;
        } else {
          i--;
          break;
        }
      }
      blocks.push(buildList(items));
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

/** The plain text of inlines (for search, previews and tests). */
export function inlineText(inlines: readonly MarkdownInline[]): string {
  return inlines.map((inline) => inline.text).join('');
}
