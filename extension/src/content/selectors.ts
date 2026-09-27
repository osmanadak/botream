/**
 * Selector generation for a picked element: a CSS selector and an XPath, each as short and as
 * stable as possible, plus the recommended one for --dompath. Stable means it does not depend on
 * generated ids/classes or on the position of the element when a better handle exists.
 */
import type { SelectorCandidate } from '../shared/protocol';

export interface SelectorSet {
  /** Recommended for --dompath. */
  selector: string;
  css: string;
  xpath: string;
}

/** Attributes meant for identifying elements, best first. */
const STABLE_ATTRIBUTES = ['data-testid', 'data-test', 'data-test-id', 'data-qa', 'data-cy', 'name', 'aria-label', 'placeholder', 'title', 'alt', 'for'];

/** Elements whose visible text identifies them well in XPath. */
const TEXT_TAGS = new Set(['a', 'button', 'label', 'option', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'td', 'li', 'summary', 'legend', 'strong', 'b', 'p', 'div']);

const MAX_TEXT_LENGTH = 50;

/** Human-written attributes: spaces and punctuation are normal there, so they are never "generated". */
const DESCRIPTIVE_ATTRIBUTES = new Set(['aria-label', 'placeholder', 'title', 'alt']);

function usableAttribute(element: Element, attribute: string): string | null {
  const value = element.getAttribute(attribute);
  if (!value || value.length > 100) return null;
  return DESCRIPTIVE_ATTRIBUTES.has(attribute) || !looksGenerated(value) ? value : null;
}

/** Ids and classes produced by frameworks/build tools (React useId, CSS modules, hashes, counters). */
export function looksGenerated(value: string): boolean {
  if (value.length > 40) return true;
  if (/\d{4,}/.test(value)) return true; // counters: item-10423
  if (/[:\s]/.test(value)) return true; // React useId: :r1:
  if (/^[a-f0-9-]{8,}$/i.test(value) && /\d/.test(value)) return true; // hashes, uuids
  if (/^(ember|ext-gen|yui_|gwt-|mui-|css-|sc-|jsx-)/i.test(value)) return true; // framework prefixes
  // CSS-module style hash suffix: Button_root__3xK9a
  const suffix = /[-_]([a-z0-9]{5,})$/i.exec(value)?.[1];
  return suffix !== undefined && /\d/.test(suffix) && /[a-z]/i.test(suffix);
}

/** CSS.escape where available (browsers), otherwise the spec algorithm (tests). */
export function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  let result = '';
  for (let index = 0; index < value.length; index++) {
    const char = value.charAt(index);
    const code = value.charCodeAt(index);
    if (code === 0) result += '�';
    else if ((code >= 0x1 && code <= 0x1f) || code === 0x7f || (index === 0 && code >= 0x30 && code <= 0x39) || (index === 1 && code >= 0x30 && code <= 0x39 && value.charCodeAt(0) === 0x2d)) {
      result += `\\${code.toString(16)} `;
    } else if (index === 0 && value.length === 1 && code === 0x2d) result += `\\${char}`;
    else if (code >= 0x80 || code === 0x2d || code === 0x5f || /[0-9A-Za-z]/.test(char)) result += char;
    else result += `\\${char}`;
  }
  return result;
}

/** An XPath string literal for any text, including text with both kinds of quotes. */
export function xpathLiteral(value: string): string {
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return `concat(${value
    .split('"')
    .map((part) => `"${part}"`)
    .join(`, '"', `)})`;
}

function cssAttribute(name: string, value: string): string {
  return `[${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

function isUniqueCss(element: Element, selector: string): boolean {
  try {
    const matches = element.ownerDocument.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === element;
  } catch {
    return false;
  }
}

function isUniqueXPath(element: Element, xpath: string): boolean {
  try {
    const result = element.ownerDocument.evaluate(xpath, element.ownerDocument, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    return result.snapshotLength === 1 && result.snapshotItem(0) === element;
  } catch {
    return false;
  }
}

function stableId(element: Element): string | null {
  const id = element.getAttribute('id');
  return id && !looksGenerated(id) ? id : null;
}

function tagOf(element: Element): string {
  return element.localName.toLowerCase();
}

/** Short visible text, or null when the element has none or too much of it. */
export function visibleText(element: Element): string | null {
  const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 0 && text.length <= MAX_TEXT_LENGTH ? text : null;
}

function humanClasses(element: Element): string[] {
  return [...element.classList].filter((name) => /^[a-z][a-z0-9_-]*$/i.test(name) && name.length <= 30 && !looksGenerated(name));
}

/** Position among siblings with the same tag (1-based), or 0 when it is the only one. */
function positionAmongSameTag(element: Element): number {
  const parent = element.parentElement;
  if (!parent) return 0;
  const same = [...parent.children].filter((child) => child.localName === element.localName);
  return same.length > 1 ? same.indexOf(element) + 1 : 0;
}

// ─── CSS ──────────────────────────────────────────────────────────────

/** Returns the selector and whether it is "stable" (id or identifying attribute). */
export function buildCss(element: Element): { css: string; stable: boolean } {
  const tag = tagOf(element);
  const id = stableId(element);
  if (id && isUniqueCss(element, `#${cssEscape(id)}`)) return { css: `#${cssEscape(id)}`, stable: true };

  for (const attribute of STABLE_ATTRIBUTES) {
    const value = usableAttribute(element, attribute);
    if (!value) continue;
    const selector = `${tag}${cssAttribute(attribute, value)}`;
    if (isUniqueCss(element, selector)) return { css: selector, stable: true };
  }

  for (const className of humanClasses(element)) {
    const selector = `${tag}.${cssEscape(className)}`;
    if (isUniqueCss(element, selector)) return { css: selector, stable: false };
  }

  // Path from the element up to an ancestor with a stable id (or the root), shortest unique suffix.
  const segments: string[] = [];
  for (let current: Element | null = element; current && current.localName !== 'html'; current = current.parentElement) {
    const currentId = current === element ? null : stableId(current);
    if (currentId) {
      segments.unshift(`#${cssEscape(currentId)}`);
    } else {
      const position = positionAmongSameTag(current);
      segments.unshift(position > 0 ? `${tagOf(current)}:nth-of-type(${position})` : tagOf(current));
    }
    const selector = segments.join(' > ');
    if (isUniqueCss(element, selector)) return { css: selector, stable: false };
    if (currentId) break;
  }
  return { css: segments.join(' > '), stable: false };
}

// ─── XPath ────────────────────────────────────────────────────────────

/** Returns the XPath and how it identifies the element. */
export function buildXPath(element: Element): { xpath: string; kind: 'id' | 'attribute' | 'text' | 'path' } {
  const tag = tagOf(element);
  const id = stableId(element);
  if (id) {
    const xpath = `//*[@id=${xpathLiteral(id)}]`;
    if (isUniqueXPath(element, xpath)) return { xpath, kind: 'id' };
  }

  for (const attribute of STABLE_ATTRIBUTES) {
    const value = usableAttribute(element, attribute);
    if (!value) continue;
    const xpath = `//${tag}[@${attribute}=${xpathLiteral(value)}]`;
    if (isUniqueXPath(element, xpath)) return { xpath, kind: 'attribute' };
  }

  const text = TEXT_TAGS.has(tag) ? visibleText(element) : null;
  if (text) {
    const xpath = `//${tag}[normalize-space()=${xpathLiteral(text)}]`;
    if (isUniqueXPath(element, xpath)) return { xpath, kind: 'text' };
  }

  const steps: string[] = [];
  for (let current: Element | null = element; current; current = current.parentElement) {
    const currentId = current === element ? null : stableId(current);
    if (currentId) {
      return { xpath: `//*[@id=${xpathLiteral(currentId)}]/${steps.join('/')}`, kind: 'path' };
    }
    const position = positionAmongSameTag(current);
    steps.unshift(position > 0 ? `${tagOf(current)}[${position}]` : tagOf(current));
  }
  return { xpath: `/${steps.join('/')}`, kind: 'path' };
}

/**
 * Both selectors plus the recommendation: a stable CSS selector first, then an XPath that uses
 * an id, attribute or text, and finally the shorter positional one.
 */
export function buildSelectors(element: Element): SelectorSet {
  const { css, stable } = buildCss(element);
  const { xpath, kind } = buildXPath(element);
  let selector: string;
  if (stable) selector = css;
  else if (kind !== 'path') selector = xpath;
  else selector = css.length <= xpath.length ? css : xpath;
  return { selector, css, xpath };
}

/**
 * The full DOM XPath from the document root, with a position on every step that has
 * same-tag siblings: /html/body/div[2]/form/input[3]. Always matches exactly this element
 * (as long as the page structure does not change).
 */
export function buildDomXPath(element: Element): string {
  const steps: string[] = [];
  for (let current: Element | null = element; current; current = current.parentElement) {
    const position = positionAmongSameTag(current);
    steps.unshift(position > 0 ? `${tagOf(current)}[${position}]` : tagOf(current));
  }
  return `/${steps.join('/')}`;
}

/**
 * Every way found to address the element, for the user to choose from: the recommended
 * selector first, then id, identifying attributes, text, class, the CSS path, the relative
 * XPath, and always the full DOM XPath. Duplicates are dropped.
 */
export function buildCandidates(element: Element, recommended: string): SelectorCandidate[] {
  const tag = tagOf(element);
  const found: SelectorCandidate[] = [];
  const add = (kind: SelectorCandidate['kind'], label: string, selector: string, unique: boolean) => {
    if (!found.some((candidate) => candidate.selector === selector)) found.push({ kind, label, selector, unique });
  };

  const id = element.getAttribute('id');
  if (id && id.length <= 100) {
    add('id', 'Id (CSS)', `#${cssEscape(id)}`, isUniqueCss(element, `#${cssEscape(id)}`));
    add('id', 'Id (XPath)', `//*[@id=${xpathLiteral(id)}]`, isUniqueXPath(element, `//*[@id=${xpathLiteral(id)}]`));
  }
  for (const attribute of STABLE_ATTRIBUTES) {
    const value = usableAttribute(element, attribute);
    if (!value) continue;
    const css = `${tag}${cssAttribute(attribute, value)}`;
    add('attribute', `Attribute ${attribute}`, css, isUniqueCss(element, css));
  }
  const text = visibleText(element);
  if (text) {
    const xpath = `//${tag}[normalize-space()=${xpathLiteral(text)}]`;
    add('text', 'Text', xpath, isUniqueXPath(element, xpath));
  }
  for (const className of humanClasses(element).slice(0, 3)) {
    const css = `${tag}.${cssEscape(className)}`;
    add('class', `Class ${className}`, css, isUniqueCss(element, css));
  }
  const { css } = buildCss(element);
  add('csspath', 'CSS path', css, isUniqueCss(element, css));
  const { xpath } = buildXPath(element);
  add('xpath', 'XPath', xpath, isUniqueXPath(element, xpath));
  const domXPath = buildDomXPath(element);
  add('domxpath', 'DOM XPath', domXPath, isUniqueXPath(element, domXPath));

  // The recommended selector leads the list.
  const index = found.findIndex((candidate) => candidate.selector === recommended);
  if (index > 0) found.unshift(...found.splice(index, 1));
  return found.slice(0, 20);
}

/**
 * Pointer targets inside SVG icons (path, use, svg) are hard to address; the nearest HTML
 * ancestor (usually the button or link around the icon) is what users mean.
 */
export function normalizeTarget(element: Element): Element {
  let current: Element | null = element;
  while (current && current.namespaceURI !== 'http://www.w3.org/1999/xhtml') current = current.parentElement;
  return current ?? element;
}
