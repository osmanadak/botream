/**
 * Object properties of a picked element for the IDE's properties table, with a default choice
 * of checked properties that finds exactly this element (checked right here on the page).
 */
import { INDEX_PROPERTY, sortProperties, webPropertiesToXPath, type ElementProperty } from '../../../packages/shared/src/dsl/element-properties';
import { buildDomXPath, buildXPath, looksGenerated, visibleText } from './selectors';

/** Attributes worth listing when present, besides id, name, type and class. */
const LISTED_ATTRIBUTES = ['placeholder', 'aria-label', 'title', 'alt', 'role', 'href', 'src', 'for', 'value'];
/** Test hooks: made for finding elements, so checked by default. */
const TEST_ATTRIBUTES = ['data-testid', 'data-test', 'data-test-id', 'data-qa', 'data-cy'];
/** Elements usually identified by what they say. */
const TEXT_TAGS = new Set(['a', 'button', 'label', 'option', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'td', 'li', 'summary', 'legend', 'strong', 'b', 'p']);
const MAX_VALUE = 300;

function matches(xpath: string): Element[] {
  try {
    const result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const found: Element[] = [];
    for (let index = 0; index < result.snapshotLength; index++) {
      const node = result.snapshotItem(index);
      if (node instanceof Element) found.push(node);
    }
    return found;
  } catch {
    return [];
  }
}

export function buildProperties(element: Element): ElementProperty[] {
  const tag = element.localName.toLowerCase();
  const properties: ElementProperty[] = [];
  const add = (name: string, value: string | null | undefined, use = false) => {
    if (value === null || value === undefined || value === '' || value.length > MAX_VALUE) return;
    if (!properties.some((property) => property.name === name)) properties.push({ name, value, use });
  };

  const id = element.getAttribute('id');
  const name = element.getAttribute('name');
  const type = element.getAttribute('type');
  const text = visibleText(element);
  const testHook = TEST_ATTRIBUTES.find((attribute) => element.hasAttribute(attribute));
  const stableId = id !== null && !looksGenerated(id);
  const stableName = name !== null && !looksGenerated(name);

  add('tag', tag, true);
  add('id', id, stableId);
  add('name', name, stableName);
  add('type', type, type !== null && (tag === 'input' || tag === 'button'));
  add('text', text, text !== null && TEXT_TAGS.has(tag) && !stableId && !stableName && !testHook);
  add('class', [...element.classList].join(' '));
  for (const attribute of LISTED_ATTRIBUTES) {
    const value = element.getAttribute(attribute);
    // Descriptive attributes identify inputs and icons without id or name.
    const describes = (attribute === 'placeholder' || attribute === 'aria-label') && !stableId && !stableName && !testHook;
    add(attribute, value, describes);
  }
  if (testHook) add(testHook, element.getAttribute(testHook), true);
  // Only a relative XPath (`//…`); a position from the root is what the DOM path already is.
  const relative = buildXPath(element).xpath;
  if (relative.startsWith('//')) add('xpath', relative);
  add('path', buildDomXPath(element));

  // Make the default choice find exactly this element: add more properties, then an index.
  const findsOnlyThis = () => {
    const xpath = webPropertiesToXPath(properties);
    const found = xpath ? matches(xpath) : [];
    return found.length === 1 && found[0] === element;
  };
  for (const extra of ['text', 'class', 'type', 'placeholder', 'aria-label', 'title', 'href']) {
    if (findsOnlyThis()) break;
    const property = properties.find((candidate) => candidate.name === extra && !candidate.use);
    if (property) property.use = true;
    // A property that does not narrow the result down stays unchecked.
    if (property && !findsOnlyThis()) {
      const xpath = webPropertiesToXPath(properties);
      if (xpath && !matches(xpath).includes(element)) property.use = false;
    }
  }
  const xpath = webPropertiesToXPath(properties) ?? `//${tag}`;
  const position = matches(xpath).indexOf(element) + 1;
  properties.push({ name: INDEX_PROPERTY, value: String(Math.max(1, position)), use: !findsOnlyThis() && position > 0 });
  // With an index that still does not work (e.g. the element is in a frame), the XPath does, or
  // else the DOM path.
  if (!findsOnlyThis()) {
    for (const locator of ['xpath', 'path']) {
      for (const property of properties) property.use = property.name === locator;
      if (findsOnlyThis()) break;
    }
    return sortProperties('web', properties);
  }
  // An XPath is checked too, the XPath before the DOM path: confirmed by the identifying
  // properties. The index is kept unchecked as the position among those properties' matches, so
  // the fallbacks (the same properties without the XPath) still find this element when the page changes.
  const index = properties.find((property) => property.name === INDEX_PROPERTY);
  for (const locator of ['xpath', 'path']) {
    const property = properties.find((candidate) => candidate.name === locator);
    if (!property || !index) continue;
    const indexUsed = index.use;
    property.use = true;
    index.use = false;
    if (findsOnlyThis()) break;
    property.use = false;
    index.use = indexUsed;
  }
  return sortProperties('web', properties);
}
