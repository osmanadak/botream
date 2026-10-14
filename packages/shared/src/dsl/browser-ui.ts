import type { Command } from '../types/commands.js';
import { BROWSER_UI_ACTIONS } from './command-definitions.js';

/** The desktop locators a browser window element can be stored with in capture --dompath. */
const LOCATOR_KINDS = ['automationid', 'name', 'classname'] as const;

/** A desktop locator: --by and --target of a desktop command. */
export interface BrowserUiLocator {
  by: 'automationid' | 'name' | 'classname' | 'xpath';
  target: string;
}

/** True for capture --technology:uia: an element of the browser's own windows, found with UI Automation. */
export function isBrowserUiCapture(command: Pick<Command, 'type' | 'params'>): boolean {
  return command.type === 'capture' && command.params.technology?.trim().toLowerCase() === 'uia';
}

/** The --dompath of a browser window element: an XPath as it is, otherwise by=target (e.g. name=Open). */
export function formatBrowserUiLocator(locator: BrowserUiLocator): string {
  return locator.by === 'xpath' ? locator.target : `${locator.by}=${locator.target}`;
}

/**
 * Reads capture --dompath of a browser window element (as the desktop --fallback and --anchor
 * locators are written): an XPath (starts with / or a bracket), or automationid=…, name=…,
 * classname=…. Null when it is none of them.
 */
export function parseBrowserUiLocator(text: string | undefined): BrowserUiLocator | null {
  const trimmed = text?.trim() ?? '';
  if (trimmed.startsWith('/') || trimmed.startsWith('(')) return { by: 'xpath', target: trimmed };
  const separator = trimmed.indexOf('=');
  if (separator <= 0) return null;
  const by = trimmed.slice(0, separator).trim().toLowerCase();
  const target = trimmed.slice(separator + 1).trim();
  return (LOCATOR_KINDS as readonly string[]).includes(by) && target.length > 0 ? { by: by as BrowserUiLocator['by'], target } : null;
}

/**
 * What keeps a capture --technology:uia from running, for the editor and the run; null when it
 * can run. It needs --window, an action the desktop command has and a desktop locator in --dompath.
 */
export function browserUiProblem(command: Pick<Command, 'type' | 'params'>): { param: string; message: string } | null {
  if (!isBrowserUiCapture(command)) return null;
  const { action, window, dompath } = command.params;
  if (action && !(BROWSER_UI_ACTIONS as readonly string[]).includes(action.toLowerCase())) {
    return { param: 'action', message: `--action:${action} works only on page elements (HTML); with UI Automation use ${BROWSER_UI_ACTIONS.join(', ')}` };
  }
  if (!window?.trim()) return { param: 'window', message: 'UI Automation needs --window: the browser window (or its dialog) the element is in' };
  if (dompath?.trim() && !parseBrowserUiLocator(dompath)) {
    return { param: 'dompath', message: `With UI Automation, --dompath is name=…, automationid=…, classname=… or an XPath, not '${dompath.trim()}'` };
  }
  return null;
}

/**
 * capture --technology:uia as the desktop command agents run: --dompath becomes --by/--target
 * in --window, gettext reads the value property, and the web-only --browser and --frame are
 * dropped. Other captures only lose --technology (auto and html run as page elements). Applied
 * when a task is sent to an agent, so every agent with desktop automation runs it.
 */
export function withBrowserUiCapturesAsDesktop(commands: readonly Command[]): Command[] {
  return commands.map((command) => {
    let converted: Command = command;
    if (command.type === 'capture' && command.params.technology !== undefined) {
      const { technology: _technology, ...params } = command.params;
      if (isBrowserUiCapture(command)) {
        const { dompath, browser: _browser, frame: _frame, ...rest } = params;
        const locator = parseBrowserUiLocator(dompath) ?? { by: 'xpath', target: dompath ?? '' };
        const action: Record<string, string> = rest.action?.toLowerCase() === 'gettext' ? { action: 'getproperty', property: 'value' } : {};
        converted = { ...command, type: 'desktop', params: { ...rest, ...action, by: locator.by, target: locator.target } };
      } else {
        converted = { ...command, params };
      }
    }
    return {
      ...converted,
      ...(command.body ? { body: withBrowserUiCapturesAsDesktop(command.body) } : {}),
      ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: withBrowserUiCapturesAsDesktop(clause.body) })) } : {}),
    };
  });
}
