import type { Command } from '../types/commands.js';

/**
 * `capture --action:extract`: reads repeating items of a web page (product cards, search results,
 * list rows) into a datatable. `--dompath` matches every item, `--columns` says what to read inside
 * one item (a JSON list), `--next` is the button that turns the page.
 *
 * The Extract data wizard builds these from clicks: two items of the same kind give the item
 * selector ({@link itemSelectorOptions}), a click on a value inside an item gives a column
 * ({@link columnFromCapture}). Everything here is pure, so editors and tests share it.
 */

/** Agent capability (sent in its handshake): it runs `capture --action:extract` and answers live previews. */
export const WEB_EXTRACT_CAPABILITY = 'web-extract';

/** What a column reads from its element; any other value is an attribute name. */
export const EXTRACT_READ_MODES = ['text', 'value', 'href', 'src', 'html'] as const;
export type ExtractReadMode = (typeof EXTRACT_READ_MODES)[number];

export interface ExtractColumn {
  /** Column name in the datatable ($row.Name$), letters, digits and _. */
  name: string;
  /** Where the value is, relative to the item: an XPath starting with . (`.` is the item itself) or a CSS selector. */
  path: string;
  /** text, value, href, src, html or an attribute name. */
  read: string;
}

const COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ATTRIBUTE_NAME = /^[A-Za-z_:][\w:.-]*$/;
/** Columns one command may have. */
export const MAX_EXTRACT_COLUMNS = 50;

export const EXTRACT_COLUMNS_EXAMPLE = '[{"name":"Title","path":".//h3","read":"text"},{"name":"Link","path":".//a","read":"href"}]';

export interface ParsedExtractColumns {
  /** What could be read (also when there is a problem, for editors). */
  columns: ExtractColumn[];
  /** The first problem, in words; null when the columns are fine. */
  problem: string | null;
}

/** Reads `--columns`; `read` defaults to text and `path` to the item itself. */
export function parseExtractColumns(value: string | undefined): ParsedExtractColumns {
  const text = value?.trim() ?? '';
  if (text === '') return { columns: [], problem: 'add at least one column' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { columns: [], problem: `expected a JSON list of columns, e.g. ${EXTRACT_COLUMNS_EXAMPLE}` };
  }
  if (!Array.isArray(data)) return { columns: [], problem: `expected a JSON list of columns, e.g. ${EXTRACT_COLUMNS_EXAMPLE}` };

  const columns: ExtractColumn[] = [];
  let problem: string | null = null;
  const report = (message: string) => {
    problem ??= message;
  };
  const seen = new Set<string>();
  data.forEach((entry: unknown, index) => {
    const position = `column ${index + 1}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      report(`${position}: expected {"name": …, "path": …, "read": …}`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const path = typeof record.path === 'string' ? record.path.trim() : record.path === undefined ? '.' : null;
    const read = typeof record.read === 'string' ? record.read.trim() : record.read === undefined ? 'text' : null;
    if (name === '') report(`${position}: give the column a name`);
    else if (!COLUMN_NAME.test(name)) report(`${position}: the name '${name}' can only have letters, digits and _ (it becomes $row.${name.replace(/\W/g, '')}$)`);
    else if (seen.has(name.toLowerCase())) report(`${position}: there is already a column named '${name}'`);
    if (path === null) report(`${position}: path must be text`);
    if (read === null || (read !== '' && !ATTRIBUTE_NAME.test(read))) report(`${position}: read must be text, value, href, src, html or an attribute name`);
    seen.add(name.toLowerCase());
    columns.push({ name, path: path || '.', read: read || 'text' });
  });
  if (columns.length === 0) report('add at least one column');
  if (columns.length > MAX_EXTRACT_COLUMNS) report(`at most ${MAX_EXTRACT_COLUMNS} columns`);
  return { columns, problem };
}

/** The `--columns` text for these columns (compact JSON, one object per column). */
export function serializeExtractColumns(columns: readonly ExtractColumn[]): string {
  return JSON.stringify(columns.map((column) => ({ name: column.name, path: column.path, read: column.read })));
}

/** How a column reads, in words (properties panel, summaries). */
export function describeReadMode(read: string): string {
  switch (read.toLowerCase()) {
    case 'text':
      return 'text';
    case 'value':
      return 'field value';
    case 'href':
      return 'link address';
    case 'src':
      return 'image address';
    case 'html':
      return 'HTML';
    default:
      return `attribute ${read}`;
  }
}

// ─── XPath generalization ───────────────────────────────────────────

interface Step {
  tag: string;
  /** Position among same-tag siblings; null when the step has none. */
  index: number | null;
}

interface SplitPath {
  /** `//*[@id="results"]` for paths anchored at an id, else empty (the path starts at the root). */
  anchor: string;
  steps: Step[];
}

const STEP = /^([A-Za-z_][\w.-]*)(?:\[(\d+)\])?$/;
const ANCHOR = /^(\/\/\*\[@id=(?:"[^"]*"|'[^']*')\])(\/.*)?$/;

/** A positional XPath (`/html/body/div[2]/ul/li[3]` or `//*[@id="x"]/ul/li[3]`) as steps; null for any other XPath. */
function splitPath(xpath: string): SplitPath | null {
  const text = xpath.trim();
  let anchor = '';
  let rest = text;
  const anchored = ANCHOR.exec(text);
  if (anchored) {
    anchor = anchored[1]!;
    rest = anchored[2] ?? '';
  } else if (!text.startsWith('/') || text.startsWith('//')) {
    return null;
  }
  const parts = rest === '' ? [] : rest.slice(1).split('/');
  const steps: Step[] = [];
  for (const part of parts) {
    const match = STEP.exec(part);
    if (!match) return null;
    steps.push({ tag: match[1]!, index: match[2] === undefined ? null : Number(match[2]) });
  }
  if (anchor === '' && steps.length === 0) return null;
  return { anchor, steps };
}

function formatSteps(steps: readonly Step[]): string {
  return steps.map((step) => (step.index === null ? step.tag : `${step.tag}[${step.index}]`)).join('/');
}

function joinPath(anchor: string, steps: readonly Step[]): string {
  const tail = formatSteps(steps);
  return anchor ? (tail ? `${anchor}/${tail}` : anchor) : `/${tail}`;
}

/**
 * One XPath for two items of the same kind: where their positional paths differ only in the
 * position of some steps, those positions are dropped, so the path matches every item —
 * `/html/body/div[2]/ul/li[1]/div` and `…/li[3]/div` give `/html/body/div[2]/ul/li/div`. Null when
 * the paths have a different shape (not items of the same list) or are the same element.
 */
export function generalizeItemXPath(first: string, second: string): string | null {
  const a = splitPath(first);
  const b = splitPath(second);
  if (!a || !b || a.anchor !== b.anchor || a.steps.length !== b.steps.length) return null;
  let differs = false;
  const steps: Step[] = [];
  for (let index = 0; index < a.steps.length; index++) {
    const left = a.steps[index]!;
    const right = b.steps[index]!;
    if (left.tag.toLowerCase() !== right.tag.toLowerCase()) return null;
    if (left.index === right.index) {
      steps.push(left);
    } else {
      differs = true;
      steps.push({ tag: left.tag, index: null });
    }
  }
  return differs ? joinPath(a.anchor, steps) : null;
}

/**
 * Where an element is inside an item: the rest of its positional path after the part that matches
 * the item pattern (a step without a position matches every position). `.` when it is the item
 * itself, null when it is not inside an item.
 */
export function relativeColumnPath(itemPattern: string, elementXPath: string): string | null {
  const item = splitPath(itemPattern);
  const element = splitPath(elementXPath);
  if (!item || !element || item.anchor !== element.anchor || element.steps.length < item.steps.length) return null;
  for (let index = 0; index < item.steps.length; index++) {
    const pattern = item.steps[index]!;
    const step = element.steps[index]!;
    if (pattern.tag.toLowerCase() !== step.tag.toLowerCase()) return null;
    if (pattern.index !== null && pattern.index !== step.index) return null;
  }
  const rest = element.steps.slice(item.steps.length);
  return rest.length === 0 ? '.' : `./${formatSteps(rest)}`;
}

/** Ids and classes made by frameworks and build tools (same rules as the capture extension). */
export function looksGeneratedName(value: string): boolean {
  if (value.length > 40) return true;
  if (/\d{4,}/.test(value)) return true;
  if (/[:\s]/.test(value)) return true;
  if (/^[a-f0-9-]{8,}$/i.test(value) && /\d/.test(value)) return true;
  if (/^(ember|ext-gen|yui_|gwt-|mui-|css-|sc-|jsx-)/i.test(value)) return true;
  const suffix = /[-_]([a-z0-9]{5,})$/i.exec(value)?.[1];
  return suffix !== undefined && /\d/.test(suffix) && /[a-z]/i.test(suffix);
}

function stableClasses(classAttribute: string | undefined): string[] {
  return (classAttribute ?? '')
    .split(/\s+/)
    .filter((name) => /^[a-z][a-z0-9_-]*$/i.test(name) && name.length <= 30 && !looksGeneratedName(name));
}

/** XPath matching the elements of a tag that have a class. */
export function classXPath(tag: string, className: string): string {
  return `//${tag}[contains(concat(' ', normalize-space(@class), ' '), ' ${className} ')]`;
}

// ─── From captures ──────────────────────────────────────────────────

/** What the wizard needs of a captured web element (CapturedWebElement has all of it). */
export interface CapturedExtractElement {
  xpath: string;
  tagName: string;
  text: string;
  candidates?: readonly { kind: string; selector: string }[] | undefined;
  properties?: readonly { name: string; value: string }[] | null | undefined;
}

function property(element: CapturedExtractElement, name: string): string | undefined {
  return element.properties?.find((entry) => entry.name === name)?.value;
}

/** The full DOM XPath of a captured element (/html/body/…), when the capture has it. */
export function domXPathOf(element: CapturedExtractElement): string | null {
  const fromCandidates = element.candidates?.find((candidate) => candidate.kind === 'domxpath')?.selector;
  const path = fromCandidates ?? property(element, 'path') ?? (element.xpath.startsWith('/') && !element.xpath.startsWith('//') ? element.xpath : undefined);
  return path ?? null;
}

export interface ItemSelectorOption {
  /** `anchored`: a path from an element with an id; `class`: elements of a tag with a class; `path`: the path from the page root. */
  kind: 'anchored' | 'class' | 'path';
  selector: string;
  /** The class the `class` option uses. */
  className?: string;
}

export interface ItemSelectorResult {
  /** Best first; empty when the two clicks are not items of the same kind. */
  options: ItemSelectorOption[];
  /**
   * The root-based pattern of the items, for working out where clicked values are inside an item
   * ({@link relativeColumnPath}); null when it could not be made.
   */
  pattern: string | null;
}

/**
 * Selectors matching every item, from two clicked items of the same kind: a path from the nearest
 * element with an id (when both captures were found that way), the path from the page root, and
 * elements with a class both items have.
 */
export function itemSelectorOptions(first: CapturedExtractElement, second: CapturedExtractElement): ItemSelectorResult {
  const options: ItemSelectorOption[] = [];
  const firstDom = domXPathOf(first);
  const secondDom = domXPathOf(second);
  const pattern = firstDom && secondDom ? generalizeItemXPath(firstDom, secondDom) : null;

  const anchored = first.xpath.startsWith('//*[@id=') ? generalizeItemXPath(first.xpath, second.xpath) : null;
  if (anchored) options.push({ kind: 'anchored', selector: anchored });
  if (pattern) options.push({ kind: 'path', selector: pattern });

  if (first.tagName.toLowerCase() === second.tagName.toLowerCase()) {
    const secondClasses = new Set(stableClasses(property(second, 'class')));
    const shared = stableClasses(property(first, 'class')).find((name) => secondClasses.has(name));
    if (shared) options.push({ kind: 'class', selector: classXPath(first.tagName.toLowerCase(), shared), className: shared });
  }
  return { options, pattern: pattern ?? anchored };
}

const TAG_NAMES: Readonly<Record<string, string>> = {
  a: 'Link',
  img: 'Image',
  h1: 'Title',
  h2: 'Title',
  h3: 'Title',
  h4: 'Title',
  h5: 'Title',
  h6: 'Title',
  button: 'Button',
  input: 'Value',
  select: 'Choice',
  textarea: 'Text',
  time: 'Date',
};

/** Words → PascalCase identifier (ASCII letters and digits only), or '' when nothing is left. */
function identifierFrom(text: string): string {
  const words = text
    // Letters with accents keep their base letter (Fiyatı → Fiyati).
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, 4);
  const name = words.map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase()).join('');
  return /^[A-Za-z]/.test(name) ? name.slice(0, 30) : '';
}

/** `name`, or name2, name3… when the name is taken (case-insensitively). */
export function uniqueColumnName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((entry) => entry.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let number = 2; ; number++) {
    if (!taken.has(`${name}${number}`.toLowerCase())) return `${name}${number}`;
  }
}

/** A column name for a clicked value: its label (aria-label, title, alt), a readable class, else what the tag is. */
export function suggestColumnName(element: CapturedExtractElement, existing: readonly string[] = []): string {
  const tag = element.tagName.toLowerCase();
  const fromLabel = ['aria-label', 'title', 'alt'].map((name) => identifierFrom(property(element, name) ?? '')).find(Boolean);
  const fromClass = stableClasses(property(element, 'class')).map(identifierFrom).find(Boolean);
  const base = fromLabel || fromClass || TAG_NAMES[tag] || 'Text';
  return uniqueColumnName(base, existing);
}

/** What to read from a clicked element: the address of an image, a field's value, a link's text (its address when it has none), else the text. */
export function suggestReadMode(element: Pick<CapturedExtractElement, 'tagName' | 'text'>): string {
  const tag = element.tagName.toLowerCase();
  if (tag === 'img') return 'src';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return 'value';
  if (tag === 'a' && element.text.trim() === '') return 'href';
  return 'text';
}

/**
 * The selector for a clicked Next button: one that finds it by its id, an identifying attribute
 * (aria-label="Next page") or its text ("Next") — those still find it on the following pages,
 * where a position may point at another page link — else the capture's recommended selector.
 */
export function nextButtonSelector(element: { selector: string; candidates?: readonly { kind: string; selector: string; unique: boolean }[] | undefined }): string {
  const stable = element.candidates?.find((candidate) => (candidate.kind === 'id' || candidate.kind === 'attribute' || candidate.kind === 'text') && candidate.unique);
  return stable?.selector ?? element.selector;
}

/**
 * The column for a value clicked inside an item, or null when the element is not inside one of
 * the items (`itemPattern` is the pattern from {@link itemSelectorOptions}).
 */
export function columnFromCapture(itemPattern: string, element: CapturedExtractElement, existing: readonly string[]): ExtractColumn | null {
  const dom = domXPathOf(element);
  const path = dom ? relativeColumnPath(itemPattern, dom) : null;
  if (path === null) return null;
  return { name: suggestColumnName(element, existing), path, read: suggestReadMode(element) };
}

/**
 * The first `capture --action:extract` in a tree, in words (e.g. "capture --action:extract on
 * line 4"), for refusing it to agents without {@link WEB_EXTRACT_CAPABILITY}; null when there is none.
 * Disabled commands are ignored.
 */
export function webExtractNeedingNewAgent(commands: readonly Command[]): string | null {
  for (const command of commands) {
    if (command.disabled) continue;
    if (command.type === 'capture' && command.params.action === 'extract') {
      return `capture --action:extract${command.line ? ` on line ${command.line}` : ''}`;
    }
    const inner = webExtractNeedingNewAgent([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
    if (inner) return inner;
  }
  return null;
}
