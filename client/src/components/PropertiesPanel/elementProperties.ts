import {
  desktopPropertiesToLocator,
  formatElementProperties,
  parseElementProperties,
  webPropertiesToXPath,
  type CommandParams,
  type ElementKind,
  type ElementProperty,
} from '@task1/shared';

/** Params that change together with the properties table: the table and the locator built from it. */
export type ParamPatch = Record<string, string | undefined>;

/** The locator the checked properties give: `--dompath` (web) or `--by/--target` (desktop); null when nothing is checked. */
export function locatorFor(kind: ElementKind, properties: readonly ElementProperty[]): ParamPatch | null {
  if (kind === 'web') {
    const xpath = webPropertiesToXPath(properties);
    return xpath ? { dompath: xpath } : null;
  }
  const locator = desktopPropertiesToLocator(properties);
  return locator ? { by: locator.by, target: locator.target } : null;
}

/** The table and, when something is checked, the locator built from it. */
export function propertiesPatch(kind: ElementKind, properties: readonly ElementProperty[]): ParamPatch {
  return { properties: formatElementProperties(properties), ...(locatorFor(kind, properties) ?? {}) };
}

/**
 * True when the command's locator is the one its properties give. False after the selector was
 * edited by hand: the properties table then no longer decides how the element is found.
 */
export function locatorMatchesProperties(kind: ElementKind, params: CommandParams): boolean {
  const properties = parseElementProperties(kind, params.properties);
  const expected = locatorFor(kind, properties);
  if (!expected) return true;
  return Object.entries(expected).every(([name, value]) => params[name] === value);
}
