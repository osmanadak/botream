import {
  desktopPropertiesToLocator,
  formatBrowserUiLocator,
  formatElementProperties,
  parseElementProperties,
  webPropertiesToXPath,
  type CommandParams,
  type ElementKind,
  type ElementProperty,
} from '@botream/shared';

/** Params that change together with the properties table: the table and the locator built from it. */
export type ParamPatch = Record<string, string | undefined>;

/**
 * Whose properties a table holds: a web page element, a desktop element, or an element of the
 * browser's own windows (capture --technology:uia: desktop properties, its locator in --dompath).
 */
export type PropertiesKind = ElementKind | 'browserui';

/** The element kind the properties are read and compared as. */
export function elementKindOf(kind: PropertiesKind): ElementKind {
  return kind === 'browserui' ? 'desktop' : kind;
}

/** The locator the checked properties give: `--dompath` (web, browser windows) or `--by/--target` (desktop); null when nothing is checked. */
export function locatorFor(kind: PropertiesKind, properties: readonly ElementProperty[]): ParamPatch | null {
  if (kind === 'web') {
    const xpath = webPropertiesToXPath(properties);
    return xpath ? { dompath: xpath } : null;
  }
  const locator = desktopPropertiesToLocator(properties);
  if (!locator) return null;
  return kind === 'browserui' ? { dompath: formatBrowserUiLocator(locator) } : { by: locator.by, target: locator.target };
}

/** The table and, when something is checked, the locator built from it. */
export function propertiesPatch(kind: PropertiesKind, properties: readonly ElementProperty[]): ParamPatch {
  return { properties: formatElementProperties(properties), ...(locatorFor(kind, properties) ?? {}) };
}

/**
 * True when the command's locator is the one its properties give. False after the selector was
 * edited by hand: the properties table then no longer decides how the element is found.
 */
export function locatorMatchesProperties(kind: PropertiesKind, params: CommandParams): boolean {
  const properties = parseElementProperties(elementKindOf(kind), params.properties);
  const expected = locatorFor(kind, properties);
  if (!expected) return true;
  return Object.entries(expected).every(([name, value]) => params[name] === value);
}
