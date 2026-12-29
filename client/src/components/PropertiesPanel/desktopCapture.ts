import {
  collectVariables,
  findNode,
  findReferences,
  formatBrowserUiLocator,
  isBrowserUiElement,
  referenceTo,
  updateParams,
  type CaptureWindow,
  type CapturedBrowserUiElement,
  type CapturedDesktopElement,
  type CapturedWebElement,
  type CapturedRegion,
  type Command,
  type DesktopTechnology,
  type OpenWindow,
  type WebCaptureElement,
  type WebTechnology,
} from '@botream/shared';
import { insertDeclaration, newId } from '@/components/Editor/editorActions';
import { nextNumberedName } from '@/components/Variables/variableNames';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { capturedTechnology } from './captureTechnology';
import { propertiesPatch, type PropertiesKind } from './elementProperties';

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * A window variable already describing this window, by name: `set --type:window` or
 * `window --action:open/attach --output:x` with the same program (or, for store apps, title).
 */
export function existingWindowVariable(commands: readonly Command[], program: string | null, title: string): string | null {
  for (const command of commands) {
    const { action, output, path, title: pattern, type, name } = command.params;
    const variable =
      command.type === 'window' && (action === 'open' || action === 'attach') ? output : command.type === 'set' && type === 'window' ? name : undefined;
    if (variable) {
      const samePath = program !== null && path !== undefined && fileName(path).toLowerCase() === program.toLowerCase();
      const sameTitle = program === null && pattern === title;
      if (samePath || sameTitle) return variable;
    }
    const nested = [...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)];
    const found = nested.length > 0 ? existingWindowVariable(nested, program, title) : null;
    if (found) return found;
  }
  return null;
}

/**
 * Title and path of the window a `--window:$name$` reference points to — from its
 * `set --type:window` declaration or its `window --action:open/attach --output` — so the agent
 * can bring it to the front when a capture starts. Parts that hold variables are left out.
 */
export function captureWindowFor(commands: readonly Command[], reference: string | undefined): CaptureWindow | undefined {
  const name = reference?.trim().match(/^\$([A-Za-z_][A-Za-z0-9_]*)\$$/)?.[1];
  if (!name) return undefined;
  const find = (list: readonly Command[]): Command | undefined => {
    for (const command of list) {
      const { action, output, type, name: declared } = command.params;
      const declares =
        (command.type === 'set' && type === 'window' && declared === name) ||
        (command.type === 'window' && (action === 'open' || action === 'attach') && output === name);
      if (declares) return command;
      const nested = find([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
      if (nested) return nested;
    }
    return undefined;
  };
  const declaration = find(commands);
  if (!declaration) return undefined;
  const literal = (value: string | undefined) => (value && findReferences(value).length === 0 ? value : undefined);
  const title = literal(declaration.params.title);
  const path = literal(declaration.params.path);
  return title || path ? { ...(title ? { title } : {}), ...(path ? { path } : {}) } : undefined;
}

/**
 * The address a `--browser:$page$` reference was opened with (`browser --action:open --url
 * --output:page`), so the capture can show that tab. Undefined for unknown pages and addresses
 * that hold variables.
 */
export function captureBrowserUrlFor(commands: readonly Command[], reference: string | undefined): string | undefined {
  const name = reference?.trim().match(/^\$([A-Za-z_][A-Za-z0-9_]*)\$$/)?.[1]?.toLowerCase();
  if (!name) return undefined;
  const find = (list: readonly Command[]): string | undefined => {
    for (const command of list) {
      const { action, output, url } = command.params;
      if (command.type === 'browser' && action === 'open' && output?.toLowerCase() === name && url && findReferences(url).length === 0) return url;
      const nested = find([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
      if (nested) return nested;
    }
    return undefined;
  };
  return find(commands);
}

/**
 * Fills --title and --path of the selected window command from an open window. The path is
 * reduced to the program name so the task works on other machines too; store apps (no path)
 * are identified by title only.
 */
export function applyWindowChoice(window: OpenWindow): void {
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return;
  const found = findNode(commands, selectedId);
  if (!found) return;
  const params: Record<string, string> = { ...found.node.params, title: window.title };
  if (window.path) params.path = fileName(window.path);
  else delete params.path;
  setCommands(updateParams(commands, selectedId, params), selectedId);
}

/** Sets the selected command's --technology (auto: removed), e.g. from the choice next to the Capture button. */
export function applyCaptureTechnology(technology: DesktopTechnology | WebTechnology): void {
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return;
  const found = findNode(commands, selectedId);
  if (!found) return;
  const { technology: _previous, ...params } = found.node.params;
  setCommands(updateParams(commands, selectedId, technology === 'auto' ? params : { ...params, technology }), selectedId);
}

/**
 * Applies a desktop capture to the selected command: sets --by/--target and, when --window is
 * still empty, points it at a window variable — reusing a matching one, or declaring
 * `set --name:windowN --type:window` at the top of the task. The program name is used when
 * known (portable between machines); store apps are matched by title.
 * --technology becomes the one the element was captured with (see capturedTechnology).
 * Returns what was added, for the confirmation message.
 */
export function applyDesktopCapture(element: CapturedDesktopElement, technology: DesktopTechnology = 'auto'): string | null {
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return null;
  const found = findNode(commands, selectedId);
  if (!found) return null;

  const params: Record<string, string> = { ...found.node.params, by: element.by, target: element.target };
  applyCaptureDetails(params, 'desktop', element);
  const stored = capturedTechnology(technology, element.technology);
  if (stored) params.technology = stored;
  else delete params.technology;
  let next: Command[] = commands.slice();
  let added: string | null = null;

  if (!params.window) {
    const variable = windowVariableFor(next, element.window);
    next = variable.commands;
    added = variable.added;
    params.window = referenceTo(variable.name);
  }

  setCommands(updateParams(next, selectedId, params), selectedId);
  return added;
}

/**
 * The object properties and screenshot of a capture: the properties table, the locator built
 * from its default choice, and the screenshot id. Captures from older agents/extensions have
 * neither; then only the locator changes and old properties are dropped (they described another element).
 */
function applyCaptureDetails(params: Record<string, string>, kind: PropertiesKind, element: CapturedWebElement | CapturedDesktopElement): void {
  delete params.properties;
  delete params.image;
  if (element.properties && element.properties.length > 0) {
    for (const [name, value] of Object.entries(propertiesPatch(kind, element.properties))) {
      if (value !== undefined) params[name] = value;
    }
  }
  if (element.screenshot) params.image = element.screenshot.imageId;
}

/**
 * Applies a web capture to the selected command: --dompath, plus the object properties and
 * screenshot. On capture commands --technology follows what was captured: an element of the
 * browser's own windows becomes uia (see applyBrowserUiCapture), a page element the choice made
 * (html, or nothing for auto). Returns what was added, for the confirmation message.
 */
export function applyWebCapture(element: WebCaptureElement, technology: WebTechnology = 'auto'): string | null {
  if (isBrowserUiElement(element)) return applyBrowserUiCapture(element);
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return null;
  const found = findNode(commands, selectedId);
  if (!found) return null;
  const params: Record<string, string> = { ...found.node.params, dompath: element.selector };
  applyCaptureDetails(params, 'web', element);
  if (found.node.type === 'capture') {
    // The window variable of a browser window element would not name the page.
    if (params.technology === 'uia') delete params.window;
    if (technology === 'html') params.technology = technology;
    else delete params.technology;
  }
  setCommands(updateParams(commands, selectedId, params), selectedId);
  return null;
}

/** Browser names at the end of a browser window's title ("Invoice - Google Chrome"). */
const BROWSER_TITLE_SUFFIXES = [' - Google Chrome', ' - Microsoft​ Edge', ' - Microsoft Edge', ' - Mozilla Firefox', ' - Opera', ' - Brave', ' - Vivaldi'];

/**
 * The title pattern of a browser window: the browser's main window changes its title with every
 * page, so it is matched by the browser's name (`* - Google Chrome`); a dialog (Open, Print) by its title.
 */
export function browserWindowTitlePattern(title: string): string {
  for (const suffix of BROWSER_TITLE_SUFFIXES) {
    const at = title.indexOf(suffix);
    if (at >= 0) return `*${title.slice(at)}`;
  }
  return title;
}

/**
 * Applies an element of the browser's own windows (capture --technology:uia): --dompath gets its
 * desktop locator (name=…, an XPath…), the properties table desktop properties, and --window the
 * window it is in — a matching window variable, or a new `set --type:window` with the browser
 * program and the window's title pattern.
 */
function applyBrowserUiCapture(element: CapturedBrowserUiElement): string | null {
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return null;
  const found = findNode(commands, selectedId);
  if (!found) return null;
  const { frame: _frame, ...kept } = found.node.params;
  const params: Record<string, string> = { ...kept, dompath: formatBrowserUiLocator(element), technology: 'uia' };
  applyCaptureDetails(params, 'browserui', element);
  const program = element.window.path ? fileName(element.window.path) : null;
  const title = browserWindowTitlePattern(element.window.title);
  const existing = existingBrowserWindowVariable(commands, program, title);
  let next: Command[] = commands.slice();
  let added: string | null = null;
  if (existing) {
    params.window = referenceTo(existing);
  } else {
    const name = nextNumberedName('window', collectVariables(commands));
    const declaration: Command = { id: newId(), type: 'set', params: { name, type: 'window', ...(program ? { path: program } : {}), title } };
    next = insertDeclaration(next, declaration);
    added = t('window variable {name}', { name: referenceTo(name) });
    params.window = referenceTo(name);
  }
  setCommands(updateParams(next, selectedId, params), selectedId);
  return added;
}

/** A `set --type:window` with this program and title pattern, by name. */
function existingBrowserWindowVariable(commands: readonly Command[], program: string | null, title: string): string | null {
  for (const command of commands) {
    const { type, name, path, title: pattern } = command.params;
    if (command.type === 'set' && type === 'window' && name && pattern === title && (program === null ? path === undefined : path !== undefined && fileName(path).toLowerCase() === program.toLowerCase())) {
      return name;
    }
    const nested = [...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)];
    const found = nested.length > 0 ? existingBrowserWindowVariable(nested, program, title) : null;
    if (found) return found;
  }
  return null;
}

/**
 * A window variable for this window: a matching existing one, or a new
 * `set --name:windowN --type:window` declared at the top of the task (program name when known,
 * portable between machines; store apps by title).
 */
function windowVariableFor(
  commands: Command[],
  window: { title: string; path?: string | null },
): { name: string; commands: Command[]; added: string | null } {
  const program = window.path ? fileName(window.path) : null;
  const existing = existingWindowVariable(commands, program, window.title);
  if (existing) return { name: existing, commands, added: null };
  const name = nextNumberedName('window', collectVariables(commands));
  const declaration: Command = {
    id: newId(),
    type: 'set',
    params: { name, type: 'window', ...(program ? { path: program } : { title: window.title }) },
  };
  return { name, commands: insertDeclaration(commands, declaration), added: t('window variable {name}', { name: referenceTo(name) }) };
}

/**
 * Applies a marked screen area to the selected `wait --type:screenchange`: --x/--y/--width/--height,
 * relative to the window. Without a --window yet, the window under the area gets a window
 * variable (so the area follows the window when it moves); over the bare desktop the area stays
 * relative to the screen. Returns what was added, for the confirmation message.
 */
export function applyRegionCapture(region: CapturedRegion): string | null {
  return applyRegionParams(region, { x: String(region.x), y: String(region.y), width: String(region.width), height: String(region.height) });
}

/**
 * Applies a picked point to the selected command (`mouse`): the two params named here (x/y or
 * tox/toy) get the position, relative to the window as for areas.
 */
export function applyPointCapture(region: CapturedRegion, names: readonly [string, string]): string | null {
  return applyRegionParams(region, { [names[0]]: String(region.x), [names[1]]: String(region.y) });
}

function applyRegionParams(region: CapturedRegion, values: Record<string, string>): string | null {
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return null;
  const found = findNode(commands, selectedId);
  if (!found) return null;

  const params: Record<string, string> = { ...found.node.params, ...values };
  let next: Command[] = commands.slice();
  let added: string | null = null;
  if (!params.window && region.window && region.windowSource === 'detected') {
    const variable = windowVariableFor(next, region.window);
    next = variable.commands;
    added = variable.added;
    params.window = referenceTo(variable.name);
  }

  setCommands(updateParams(next, selectedId, params), selectedId);
  return added;
}
