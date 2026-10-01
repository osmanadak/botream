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
}

export type ElementKind = 'web' | 'desktop';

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
  if (kind === 'web' && name === 'path') return 'Full position in the page; breaks when the page layout changes';
  return undefined;
}

// ─── The --properties param ───────────────────────────────────────────

/**
 * `{"match": {"tag": "input", "id": "email"}, "other": {"class": "form-control"}}` — checked
 * properties under `match`, the rest under `other`.
 */
export function formatElementProperties(properties: readonly ElementProperty[]): string | undefined {
  if (properties.length === 0) return undefined;
  const group = (use: boolean) =>
    `{${properties
      .filter((property) => property.use === use)
      .map((property) => `${JSON.stringify(property.name)}: ${JSON.stringify(property.value)}`)
      .join(', ')}}`;
  return `{"match": ${group(true)}, "other": ${group(false)}}`;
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
  const record = parsed as { match?: unknown; other?: unknown };
  return sortProperties(kind, [...read(record.match, true), ...read(record.other, false)]);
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

  const path = used.find((property) => property.name === 'path')?.value.trim();
  const tag = used.find((property) => property.name === 'tag')?.value.trim().toLowerCase();
  const conditions: string[] = [];
  for (const { name, value } of used) {
    if (name === 'path' || (name === 'tag' && !path && tag && !tag.includes('*'))) continue;
    switch (name) {
      case 'tag':
        conditions.push(wildcardCondition('local-name()', value.trim().toLowerCase()));
        break;
      case 'text':
        conditions.push(wildcardCondition('normalize-space(.)', value.replace(/\s+/g, ' ').trim()));
        break;
      case 'class':
        if (value.includes('*')) conditions.push(wildcardCondition('@class', value));
        else
          for (const className of value.split(/\s+/).filter(Boolean)) {
            conditions.push(`contains(concat(" ", normalize-space(@class), " "), ${xpathLiteral(` ${className} `)})`);
          }
        break;
      default:
        // Any other property is an attribute of that name.
        conditions.push(value === '*' ? `@${name}` : wildcardCondition(`@${name}`, value));
    }
  }
  const base = path || `//${tag && !tag.includes('*') ? tag : '*'}`;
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
  if (used.length === 1 && index === null && only && ['automationid', 'name', 'classname'].includes(only.name) && !only.value.includes('*')) {
    return { by: only.name as DesktopLocator['by'], target: only.value };
  }
  const controlType = used.find((property) => property.name === 'controltype')?.value.trim();
  const conditions = used
    .filter((property) => DESKTOP_ATTRIBUTES[property.name])
    .map((property) => wildcardCondition(`@${DESKTOP_ATTRIBUTES[property.name]}`, property.value));
  const base = `//${controlType && /^[A-Za-z]+$/.test(controlType) ? controlType : '*'}`;
  const xpath = conditions.length > 0 ? `${base}[${conditions.join(' and ')}]` : base;
  return { by: 'xpath', target: index === null ? xpath : `(${xpath})[${index}]` };
}
