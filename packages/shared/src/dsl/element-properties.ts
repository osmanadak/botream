/**
 * Object properties of a captured element (as in Automation Anywhere): every property read at
 * capture time, each with a checkbox. The element is found by the checked properties only — all
 * of them must match; `*` in a value is a wildcard (`Invoice*`, `*total*`).
 *
 * The table is kept in the command's `--properties` param and compiled into the locator the agent
 * runs: `--dompath` (an XPath) for web elements, `--by`/`--target` for desktop elements. So agents
 * need nothing new, and the locator stays visible and editable.
 *
 * This module has no imports: the Chrome extension bundles it too (to check at capture time that
 * the default selection finds exactly the clicked element).
 */

export interface ElementProperty {
  name: string;
  value: string;
  /** Checked: the element must have this value. */
  use: boolean;
  /** How the value is compared; when missing, `wildcard` if the value has a `*`, otherwise `equals`. */
  op?: MatchOperator;
}

export type ElementKind = 'web' | 'desktop';

/** How a checked property's value is compared with the element's (the Operator column). */
export const MATCH_OPERATORS = ['equals', 'notequal', 'contains', 'startswith', 'endswith', 'wildcard'] as const;
export type MatchOperator = (typeof MATCH_OPERATORS)[number];

export const MATCH_OPERATOR_LABELS: Readonly<Record<MatchOperator, string>> = {
  equals: 'Equals',
  notequal: 'Not equal to',
  contains: 'Contains',
  startswith: 'Starts with',
  endswith: 'Ends with',
  wildcard: 'Wildcard (*)',
};

function isMatchOperator(value: unknown): value is MatchOperator {
  return typeof value === 'string' && (MATCH_OPERATORS as readonly string[]).includes(value);
}

/** The operator a property is compared with (see {@link ElementProperty.op}). */
export function operatorOf(property: Pick<ElementProperty, 'value' | 'op'>): MatchOperator {
  return property.op ?? (property.value.includes('*') ? 'wildcard' : 'equals');
}

/**
 * Whether a property can be compared other than by Equals: the XPaths and the index find the
 * element themselves, and the control type is the step name of the desktop XPath.
 */
export function propertyTakesOperator(kind: ElementKind, name: string): boolean {
  if (name === INDEX_PROPERTY) return false;
  return kind === 'web' ? !WEB_LOCATOR_PROPERTIES.includes(name) : name !== 'controltype';
}

/**
 * Web properties holding an XPath the locator starts from instead of `//tag`: `xpath` (built from
 * the id, an attribute or the text where it can be) before `path` (the full DOM position).
 */
const WEB_LOCATOR_PROPERTIES: readonly string[] = ['xpath', 'path'];

/** Position among all elements matching the other checked properties (1 = first). */
export const INDEX_PROPERTY = 'index';

/** Web properties in table order; other attributes follow in capture order. */
export const WEB_PROPERTY_ORDER = [
  'tag',
  'id',
  'name',
  'type',
  'text',
  'class',
  'placeholder',
  'aria-label',
  'title',
  'alt',
  'role',
  'value',
  'href',
  'src',
  'for',
  'data-testid',
  'xpath',
  'path',
  INDEX_PROPERTY,
] as const;

export const DESKTOP_PROPERTY_ORDER = ['controltype', 'automationid', 'name', 'classname', 'helptext', INDEX_PROPERTY] as const;

const LABELS: Readonly<Record<string, string>> = {
  tag: 'HTML tag',
  id: 'HTML id',
  name: 'HTML name',
  type: 'HTML type',
  text: 'Inner text',
  class: 'HTML class',
  xpath: 'XPath',
  path: 'DOM XPath',
  value: 'Value attribute',
  href: 'Link (href)',
  src: 'Source (src)',
  index: 'Index',
  controltype: 'Control type',
  automationid: 'Automation ID',
  classname: 'Class name',
  helptext: 'Help text',
};

export function propertyLabel(kind: ElementKind, name: string): string {
  if (kind === 'desktop' && name === 'name') return 'Name';
  return LABELS[name] ?? name;
}

/** What a property compares, for the table's tooltip. */
export function propertyHint(kind: ElementKind, name: string): string | undefined {
  if (name === INDEX_PROPERTY) return 'When several elements match the other checked properties: which one (1 = first on the page / in the window)';
  if (kind === 'web' && name === 'text') return 'Visible text, spaces collapsed';
  if (kind === 'web' && name === 'class') return 'Every listed class must be present (in any order)';
  if (kind === 'web' && name === 'xpath') return 'Built from the id, an attribute or the text where it can be; used before the DOM XPath';
  if (kind === 'web' && name === 'path') return 'Full position in the page; breaks when the page layout changes';
  return undefined;
}

const DESKTOP_OBJECT_TYPES: Readonly<Record<string, string>> = {
  edit: 'Text box',
  document: 'Text area',
  button: 'Button',
  splitbutton: 'Button',
  checkbox: 'Check box',
  radiobutton: 'Radio button',
  combobox: 'Drop-down list',
  list: 'List',
  listitem: 'List item',
  tree: 'Tree',
  treeitem: 'Tree item',
  tab: 'Tab',
  tabitem: 'Tab item',
  table: 'Table',
  datagrid: 'Table',
  dataitem: 'Table row',
  hyperlink: 'Link',
  menuitem: 'Menu item',
  text: 'Label',
  image: 'Image',
  window: 'Window',
  pane: 'Pane',
};

/**
 * What kind of object the element is, read from its properties (the Object type of Automation
 * Anywhere): Text box, Button, Check box, Drop-down list, Link… Undefined when it cannot be told.
 */
export function elementObjectType(kind: ElementKind, properties: readonly ElementProperty[]): string | undefined {
  const value = (name: string) => properties.find((property) => property.name === name)?.value.trim().toLowerCase() ?? '';
  if (kind === 'desktop') {
    const controlType = value('controltype');
    return controlType ? (DESKTOP_OBJECT_TYPES[controlType] ?? properties.find((property) => property.name === 'controltype')!.value) : undefined;
  }
  const tag = value('tag');
  const type = value('type');
  const role = value('role');
  if (tag === 'input') {
    if (type === 'checkbox') return 'Check box';
    if (type === 'radio') return 'Radio button';
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'Button';
    if (type === 'file') return 'File upload';
    if (type === 'hidden') return 'Hidden field';
    return 'Text box';
  }
  if (tag === 'textarea') return 'Text area';
  if (tag === 'select') return 'Drop-down list';
  if (tag === 'button' || role === 'button') return 'Button';
  if (tag === 'a') return 'Link';
  if (tag === 'img') return 'Image';
  if (tag === 'table') return 'Table';
  if (tag === 'tr') return 'Table row';
  if (tag === 'td' || tag === 'th') return 'Table cell';
  if (tag === 'label') return 'Label';
  if (tag === 'iframe' || tag === 'frame') return 'Frame';
  if (role === 'checkbox') return 'Check box';
  if (role === 'combobox' || role === 'listbox') return 'Drop-down list';
  if (role === 'link') return 'Link';
  if (role === 'tab') return 'Tab';
  if (role === 'menuitem') return 'Menu item';
  if (role === 'textbox') return 'Text box';
  return tag ? 'Element' : undefined;
}

// ─── The --properties param ───────────────────────────────────────────

/**
 * `{"match": {"tag": "input", "id": "email"}, "other": {"class": "form-control"}}` — checked
 * properties under `match`, the rest under `other`. Operators other than the one a value implies
 * (see {@link operatorOf}) follow under `ops`: `"ops": {"text": "contains"}`.
 */
export function formatElementProperties(properties: readonly ElementProperty[]): string | undefined {
  if (properties.length === 0) return undefined;
  const entries = (list: readonly ElementProperty[], value: (property: ElementProperty) => string) =>
    `{${list.map((property) => `${JSON.stringify(property.name)}: ${JSON.stringify(value(property))}`).join(', ')}}`;
  const group = (use: boolean) => entries(properties.filter((property) => property.use === use), (property) => property.value);
  const explicit = properties.filter((property) => property.op !== undefined && property.op !== operatorOf({ value: property.value }));
  const ops = explicit.length > 0 ? `, "ops": ${entries(explicit, (property) => property.op!)}` : '';
  return `{"match": ${group(true)}, "other": ${group(false)}${ops}}`;
}

/** The table of a `--properties` value in display order; empty when missing or invalid. */
export function parseElementProperties(kind: ElementKind, text: string | undefined): ElementProperty[] {
  if (!text?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
  const read = (group: unknown, use: boolean): ElementProperty[] =>
    typeof group === 'object' && group !== null && !Array.isArray(group)
      ? Object.entries(group).map(([name, value]) => ({ name, value: typeof value === 'string' ? value : String(value), use }))
      : [];
  const record = parsed as { match?: unknown; other?: unknown; ops?: unknown };
  const ops = typeof record.ops === 'object' && record.ops !== null && !Array.isArray(record.ops) ? (record.ops as Record<string, unknown>) : {};
  const withOperator = (property: ElementProperty): ElementProperty => {
    const op = ops[property.name];
    return isMatchOperator(op) && propertyTakesOperator(kind, property.name) ? { ...property, op } : property;
  };
  return sortProperties(kind, [...read(record.match, true), ...read(record.other, false)].map(withOperator));
}

/** Known properties in their fixed order, then the others (e.g. web attributes) as they came. */
export function sortProperties(kind: ElementKind, properties: readonly ElementProperty[]): ElementProperty[] {
  const order: readonly string[] = kind === 'web' ? WEB_PROPERTY_ORDER : DESKTOP_PROPERTY_ORDER;
  const rank = (name: string) => {
    const index = order.indexOf(name);
    // The index always comes last.
    return name === INDEX_PROPERTY ? Number.MAX_SAFE_INTEGER : index === -1 ? order.length : index;
  };
  return properties
    .map((property, position) => ({ property, position }))
    .sort((a, b) => rank(a.property.name) - rank(b.property.name) || a.position - b.position)
    .map(({ property }) => property);
}

// ─── Compiling to a locator ───────────────────────────────────────────

/** An XPath string literal for any text, including text with both kinds of quotes. */
export function xpathLiteral(value: string): string {
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return `concat(${value
    .split('"')
    .map((part) => `"${part}"`)
    .join(`, '"', `)})`;
}

/**
 * `expression` compared with a value where `*` stands for any text: `Invoice*` starts with,
 * `*.pdf` ends with, `*total*` contains (several middle parts must each be contained).
 */
export function wildcardCondition(expression: string, pattern: string): string {
  if (!pattern.includes('*')) return `${expression}=${xpathLiteral(pattern)}`;
  const parts = pattern.split('*');
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  const conditions: string[] = [];
  if (first) conditions.push(`starts-with(${expression}, ${xpathLiteral(first)})`);
  for (const middle of parts.slice(1, -1)) if (middle) conditions.push(`contains(${expression}, ${xpathLiteral(middle)})`);
  // XPath 1.0 has no ends-with.
  if (last) conditions.push(`substring(${expression}, string-length(${expression}) - ${last.length - 1})=${xpathLiteral(last)}`);
  return conditions.length > 0 ? conditions.join(' and ') : 'true()';
}

/** `expression` compared with `value` by `op` (XPath 1.0, so it runs in browsers and in FlaUI). */
export function matchCondition(expression: string, value: string, op: MatchOperator): string {
  const literal = xpathLiteral(value);
  switch (op) {
    case 'equals':
      return `${expression}=${literal}`;
    case 'notequal':
      return `not(${expression}=${literal})`;
    case 'contains':
      return value === '' ? 'true()' : `contains(${expression}, ${literal})`;
    case 'startswith':
      return value === '' ? 'true()' : `starts-with(${expression}, ${literal})`;
    case 'endswith':
      return value === '' ? 'true()' : `substring(${expression}, string-length(${expression}) - ${value.length - 1})=${literal}`;
    case 'wildcard':
      return wildcardCondition(expression, value);
  }
}

const checked = (properties: readonly ElementProperty[]) => properties.filter((property) => property.use && property.name.trim() !== '');

function indexOf(properties: readonly ElementProperty[]): number | null {
  const index = checked(properties).find((property) => property.name === INDEX_PROPERTY);
  const value = index ? Number.parseInt(index.value, 10) : Number.NaN;
  return Number.isInteger(value) && value >= 1 ? value : null;
}

/**
 * The XPath that finds the web element having every checked property, e.g.
 * `//input[@name="email" and @type="text"]`, or `(//button[normalize-space(.)="Save"])[2]`
 * with an index. Null when nothing is checked.
 */
export function webPropertiesToXPath(properties: readonly ElementProperty[]): string | null {
  const used = checked(properties).filter((property) => property.name !== INDEX_PROPERTY);
  const index = indexOf(properties);
  if (used.length === 0) return index === null ? null : `(//*)[${index}]`;

  // A checked XPath is the base; the XPath before the DOM path when both are checked.
  let path = WEB_LOCATOR_PROPERTIES.map((name) => used.find((property) => property.name === name)?.value.trim()).find(Boolean);
  const tagProperty = used.find((property) => property.name === 'tag');
  const tag = tagProperty?.value.trim().toLowerCase();
  const tagExact = tagProperty !== undefined && operatorOf(tagProperty) === 'equals';
  // `//*[@id="email"]` with the tag input: `//input[@id="email"]` (one step only; in
  // `//*[@id="form"]/div/input` the `*` is an ancestor).
  if (path && tag && tagExact && /^[a-z][a-z0-9-]*$/.test(tag) && path.startsWith('//*[') && !path.slice(3).includes('/')) path = `//${tag}${path.slice(3)}`;
  // The tag is the base step, or already the path's last step (`/html/body/form/input[2]`, `//input[@name="q"]`).
  const tagInBase = tag !== undefined && tagExact && (!path || new RegExp(`/${tag.replace(/[^a-z0-9-]/g, '\\$&')}(\\[.*\\])?$`, 'i').test(path));
  const conditions: string[] = [];
  for (const property of used) {
    const { name, value } = property;
    const op = operatorOf(property);
    if (WEB_LOCATOR_PROPERTIES.includes(name) || (name === 'tag' && tagInBase)) continue;
    switch (name) {
      case 'tag':
        conditions.push(matchCondition('local-name()', value.trim().toLowerCase(), op));
        break;
      case 'text':
        conditions.push(matchCondition('normalize-space(.)', value.replace(/\s+/g, ' ').trim(), op));
        break;
      case 'class':
        if (op !== 'equals') conditions.push(matchCondition('@class', value, op));
        else
          for (const className of value.split(/\s+/).filter(Boolean)) {
            conditions.push(`contains(concat(" ", normalize-space(@class), " "), ${xpathLiteral(` ${className} `)})`);
          }
        break;
      default:
        // Any other property is an attribute of that name.
        conditions.push(value === '*' && op === 'wildcard' ? `@${name}` : matchCondition(`@${name}`, value, op));
    }
  }
  // A union (`//a | //b`) takes the conditions as a whole.
  const base = path ? (path.includes('|') && conditions.length > 0 ? `(${path})` : path) : `//${tag && tagExact ? tag : '*'}`;
  const xpath = conditions.length > 0 ? `${base}[${conditions.join(' and ')}]` : base;
  return index === null ? xpath : `(${xpath})[${index}]`;
}

/** UI Automation property → the attribute FlaUI's XPath knows. */
const DESKTOP_ATTRIBUTES: Readonly<Record<string, string>> = {
  automationid: 'AutomationId',
  name: 'Name',
  classname: 'ClassName',
  helptext: 'HelpText',
};

export interface DesktopLocator {
  by: 'automationid' | 'name' | 'classname' | 'xpath';
  target: string;
}

/**
 * The `desktop --by/--target` that finds the element having every checked property: a single
 * exact AutomationId, Name or ClassName is looked up directly; anything else becomes an XPath
 * such as `//Button[@Name="OK" and starts-with(@AutomationId, "btn")]`. Null when nothing is checked.
 */
export function desktopPropertiesToLocator(properties: readonly ElementProperty[]): DesktopLocator | null {
  const used = checked(properties).filter((property) => property.name !== INDEX_PROPERTY);
  const index = indexOf(properties);
  if (used.length === 0) return index === null ? null : { by: 'xpath', target: `(//*)[${index}]` };

  const [only] = used;
  if (used.length === 1 && index === null && only && ['automationid', 'name', 'classname'].includes(only.name) && operatorOf(only) === 'equals') {
    return { by: only.name as DesktopLocator['by'], target: only.value };
  }
  const controlType = used.find((property) => property.name === 'controltype')?.value.trim();
  const conditions = used
    .filter((property) => DESKTOP_ATTRIBUTES[property.name])
    .map((property) => matchCondition(`@${DESKTOP_ATTRIBUTES[property.name]}`, property.value, operatorOf(property)));
  const base = `//${controlType && /^[A-Za-z]+$/.test(controlType) ? controlType : '*'}`;
  const xpath = conditions.length > 0 ? `${base}[${conditions.join(' and ')}]` : base;
  return { by: 'xpath', target: index === null ? xpath : `(${xpath})[${index}]` };
}

// ─── Self-healing ─────────────────────────────────────────────────────

/**
 * The properties table after a self-healing suggestion is applied: the values of the element the
 * agent used instead (`healed`, plus its DOM path on the web), with the same properties checked
 * where that element has them. Properties it lacks are dropped, new ones are added unchecked, and
 * the index is unchecked (positions changed). When no identifying property stays checked, the
 * DOM path (web) or the control type and the first of AutomationId, Name and ClassName (desktop)
 * are checked instead, so the locator never matches every element of the type.
 */
export function applyHealedProperties(
  kind: ElementKind,
  properties: readonly ElementProperty[],
  healed: Readonly<Record<string, string>>,
  healedLocator: string,
): ElementProperty[] {
  const gate = kind === 'web' ? 'tag' : 'controltype';
  const values = new Map(Object.entries(healed).map(([name, value]) => [name.toLowerCase(), value] as const));
  values.delete(INDEX_PROPERTY);
  if (kind === 'web' && healedLocator.startsWith('/')) values.set('path', healedLocator);

  const next: ElementProperty[] = [];
  for (const property of properties) {
    if (property.name === INDEX_PROPERTY) {
      next.push({ ...property, use: false });
      continue;
    }
    // What the element must not be stays as the author wrote it.
    if (operatorOf(property) === 'notequal') {
      next.push({ ...property });
      values.delete(property.name);
      continue;
    }
    const value = values.get(property.name);
    if (value === undefined || value === '') continue;
    next.push({ name: property.name, value, use: property.use });
    values.delete(property.name);
  }
  for (const [name, value] of values) {
    if (value !== '') next.push({ name, value, use: false });
  }

  if (!next.some((property) => property.use && property.name !== gate && property.name !== INDEX_PROPERTY && operatorOf(property) !== 'notequal')) {
    const identifying = kind === 'desktop' ? ['automationid', 'name', 'classname'].find((name) => next.some((property) => property.name === name)) : undefined;
    for (const property of next) {
      property.use = kind === 'web' ? property.name === 'path' : property.name === gate || property.name === identifying;
    }
  }
  return sortProperties(kind, next);
}

// ─── Fallback locators (--fallback) ───────────────────────────────────

/** Separates the alternatives in a `--fallback` value (selectors never contain it). */
export const FALLBACK_SEPARATOR = ' || ';

/** Web properties that identify an element on their own, most stable first. */
const WEB_IDENTIFYING = ['data-testid', 'id', 'name', 'aria-label', 'placeholder', 'title', 'for', 'href', 'src', 'alt', 'text', 'value'] as const;

const DESKTOP_IDENTIFYING = ['automationid', 'name', 'helptext', 'classname'] as const;

/** Values that change between sessions or builds are no help to find the element again later. */
function stableValue(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === '*') return false;
  // Generated ids: hex blobs, GUIDs, framework counters (ext-gen123, :r1a:, mui-7), long digit runs.
  if (/^[0-9a-f]{12,}$/i.test(trimmed) || /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(trimmed)) return false;
  if (/^(ext-|yui_|:r[0-9a-z]+:|mui-\d|radix-)/i.test(trimmed) || /\d{5,}/.test(trimmed)) return false;
  return true;
}

/**
 * The properties by name, for fallbacks that use one property alone. A value compared with
 * Not equal to says what the element is not, so it cannot find the element by itself.
 */
function propertyMap(properties: readonly ElementProperty[]): Map<string, ElementProperty> {
  const map = new Map<string, ElementProperty>();
  for (const property of properties) {
    const name = property.name.trim();
    if (name && !map.has(name) && operatorOf(property) !== 'notequal') map.set(name, property);
  }
  return map;
}

/** One property, checked, compared as in the table. */
const alone = (property: ElementProperty): ElementProperty => ({ name: property.name, value: property.value, use: true, ...(property.op ? { op: property.op } : {}) });

/**
 * Other ways to find a web element when its selector no longer matches, built from the whole
 * properties table (checked or not): the checked properties without the index (the most common
 * break), then the tag with one identifying property each. Never contains the primary selector.
 */
export function webFallbackSelectors(properties: readonly ElementProperty[], primary?: string | null): string[] {
  const all = propertyMap(properties);
  const tagEntry = all.get('tag');
  const tag = tagEntry?.value.trim().toLowerCase();
  const tagProperty: ElementProperty[] = tag && tagEntry && operatorOf(tagEntry) === 'equals' ? [{ name: 'tag', value: tag, use: true }] : [];
  const results: string[] = [];
  const add = (selector: string | null) => {
    if (selector && selector !== primary && !results.includes(selector)) results.push(selector);
  };

  const withoutIndex = properties.filter((property) => property.use && property.name !== INDEX_PROPERTY && !WEB_LOCATOR_PROPERTIES.includes(property.name));
  // With an XPath checked, an unchecked index above 1 is the position among the matches of the
  // other checked properties (as captured), tried before those properties alone.
  const index = properties.find((property) => property.name === INDEX_PROPERTY);
  const pathUsed = properties.some((property) => property.use && WEB_LOCATOR_PROPERTIES.includes(property.name));
  if (pathUsed && index && !index.use && /^\d+$/.test(index.value.trim()) && Number(index.value) > 1 && withoutIndex.length > 0) {
    add(webPropertiesToXPath([...withoutIndex, { ...index, use: true }]));
  }
  if (withoutIndex.length > 0) add(webPropertiesToXPath(withoutIndex));
  // The captured XPath alone, unless it is a position from the root (as fragile as the DOM path).
  const captured = all.get('xpath')?.value.trim();
  if (captured && !/^\/[^/]/.test(captured)) add(captured);
  for (const name of WEB_IDENTIFYING) {
    const property = all.get(name);
    if (property === undefined || !stableValue(property.value)) continue;
    if (name === 'text' && property.value.trim().length > 80) continue; // long texts change
    add(webPropertiesToXPath([...tagProperty, alone(property)]));
  }
  return results;
}

/**
 * Other ways to find a desktop element: the checked properties without the index, then the
 * control type with one identifying property each, then the identifying property alone.
 */
export function desktopFallbackLocators(properties: readonly ElementProperty[], primary?: DesktopLocator | null): DesktopLocator[] {
  const all = propertyMap(properties);
  const controlType = all.get('controltype')?.value.trim();
  const typeProperty: ElementProperty[] = controlType && /^[A-Za-z]+$/.test(controlType) ? [{ name: 'controltype', value: controlType, use: true }] : [];
  const results: DesktopLocator[] = [];
  const add = (locator: DesktopLocator | null) => {
    if (!locator) return;
    if (primary && locator.by === primary.by && locator.target === primary.target) return;
    if (!results.some((known) => known.by === locator.by && known.target === locator.target)) results.push(locator);
  };

  const withoutIndex = properties.filter((property) => property.use && property.name !== INDEX_PROPERTY);
  if (withoutIndex.length > 0) add(desktopPropertiesToLocator(withoutIndex));
  for (const name of DESKTOP_IDENTIFYING) {
    const property = all.get(name);
    if (property === undefined || !stableValue(property.value)) continue;
    if (typeProperty.length > 0) add(desktopPropertiesToLocator([...typeProperty, alone(property)]));
    add(desktopPropertiesToLocator([alone(property)]));
  }
  return results;
}

/** `by=target` as written in a desktop `--fallback` or `--anchor` value. */
export function formatDesktopLocator(locator: DesktopLocator): string {
  return locator.by === 'xpath' ? locator.target : `${locator.by}=${locator.target}`;
}

/**
 * The `--fallback` value an element command runs with: what the author wrote, followed by the
 * alternatives derived from its `--properties` table. Undefined when there is nothing to add.
 */
export function fallbackParamFor(params: Readonly<Record<string, string | undefined>>, kind: ElementKind): string | undefined {
  const properties = parseElementProperties(kind, params.properties);
  const written = params.fallback?.trim() ? params.fallback.split(FALLBACK_SEPARATOR).map((part) => part.trim()).filter(Boolean) : [];
  const derived =
    kind === 'web'
      ? webFallbackSelectors(properties, params.dompath)
      : desktopFallbackLocators(properties, params.by && params.target ? { by: params.by as DesktopLocator['by'], target: params.target } : null).map(formatDesktopLocator);
  const all = [...written, ...derived.filter((candidate) => !written.includes(candidate))];
  return all.length > 0 ? all.join(FALLBACK_SEPARATOR) : undefined;
}
