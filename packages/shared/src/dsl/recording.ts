import type { RecordedStep } from '../schemas/capture-schemas.js';
import type { Command, CommandParams } from '../types/commands.js';
import { desktopPropertiesToLocator, formatElementProperties, webPropertiesToXPath } from './element-properties.js';

/** The window of a desktop step, as the recorder reports it. */
export interface RecordedWindow {
  title: string;
  path?: string | null;
}

export interface RecordingOptions {
  /** Variable that holds the page: `browser --action:open --output:<name>`, then `--browser:$name$`. */
  browserVariable: string;
  /**
   * The task already has the page in `browserVariable` (the selected command's browser): no
   * `browser --action:open` is added for the page the recording started on.
   */
  pageExists?: boolean;
  createId: () => string;
  /** A window variable the task already has for this window; used instead of attaching it again. */
  existingWindowVariable?: (window: RecordedWindow) => string | undefined;
  /** True when a variable name is in use; new window variables get the next free `windowN`. */
  isTaken?: (name: string) => boolean;
}

const PASSWORD_NOTE = 'Enter the password here: keep it in a vault and use a credential variable ($cred.Password$)';

/**
 * Starts the comment before a value the task must work out when it runs (a date relative to
 * today...); refining the recording turns it into commands that compute the value.
 */
export const COMPUTED_VALUE_NOTE = 'Computed value:';

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * Browser and desktop steps in the order they happened. Steps without a time (older extensions)
 * keep their place after the step before them.
 */
export function orderRecordedSteps(steps: readonly RecordedStep[]): RecordedStep[] {
  let last = 0;
  const timed = steps.map((step, index) => {
    if (typeof step.at === 'number') last = step.at;
    return { step, index, at: last };
  });
  return timed.sort((a, b) => a.at - b.at || a.index - b.index).map((entry) => entry.step);
}

/**
 * The commands a recording becomes. Browser: `browser --action:open` for the first page, a
 * `capture` per click, text, choice, check, submit and keys, `browser --action:navigate` for
 * addresses typed in. Desktop: `window --action:attach` the first time a window is used, then a
 * `desktop` command per click, `sendkeys` for what was typed and `mouse` for the wheel and drags. Elements get the object
 * properties the recorder read, so the locator is the one a capture would give and fallback
 * locators work later.
 */
export function recordingToCommands(steps: readonly RecordedStep[], options: RecordingOptions): Command[] {
  const { browserVariable, createId } = options;
  const page = `$${browserVariable}$`;
  const commands: Command[] = [];
  const add = (type: Command['type'], params: CommandParams) => commands.push({ id: createId(), type, params });
  const windows = new Map<string, string>();
  const newNames = new Set<string>();

  /** The window variable of a desktop step, attaching the window the first time. */
  const windowVariable = (window: RecordedWindow): string => {
    const program = window.path ? fileName(window.path) : null;
    const key = (program ?? `title:${window.title}`).toLowerCase();
    const known = windows.get(key);
    if (known) return known;
    let name = options.existingWindowVariable?.(window);
    if (!name) {
      let n = 1;
      while (options.isTaken?.(`window${n}`) || newNames.has(`window${n}`)) n++;
      name = `window${n}`;
      newNames.add(name);
      add('window', { action: 'attach', ...(program ? { path: program } : { title: window.title }), output: name });
    }
    windows.set(key, name);
    return name;
  };

  for (const step of orderRecordedSteps(steps)) {
    if (step.source === 'desktop') {
      addDesktopStep(step, add, windowVariable);
      continue;
    }
    switch (step.action) {
      case 'open':
        if (step.url && !options.pageExists) add('browser', { action: 'open', url: step.url, output: browserVariable });
        break;
      case 'navigate':
        if (step.url) add('browser', { browser: page, action: 'navigate', url: step.url });
        break;
      case 'scroll': {
        // The page itself (no element), or a list or panel that scrolls inside it.
        const amount = String(Math.round((step.amount ?? 0) * 100) / 100);
        if (amount === '0') break;
        if (step.element) add('capture', { browser: page, action: 'scroll', ...webElementParams(step), amount });
        else add('browser', { browser: page, action: 'scroll', amount });
        break;
      }
      default: {
        if (!step.element) break;
        const params: CommandParams = { browser: page, action: step.action === 'keys' ? 'sendkeys' : step.action, ...webElementParams(step) };
        if (step.frame) params.frame = step.frame;
        if (step.valueRule && !step.secret) add('comment', { text: `${COMPUTED_VALUE_NOTE} ${step.valueRule} (recorded: ${step.value ?? step.keys ?? ''})` });
        if (step.action === 'settext') {
          if (step.secret) add('comment', { text: PASSWORD_NOTE });
          params.value = step.secret ? '' : (step.value ?? '');
        } else if (step.action === 'select') {
          params.value = step.value ?? '';
        } else if (step.action === 'keys') {
          // Keys typed into a password field are not recorded: only the note to enter the password stays.
          if (step.secret || !step.keys) {
            if (step.secret) add('comment', { text: PASSWORD_NOTE });
            break;
          }
          params.keys = step.keys;
        }
        add('capture', params);
      }
    }
  }
  return commands;
}

function addDesktopStep(step: RecordedStep, add: (type: Command['type'], params: CommandParams) => void, windowVariable: (window: RecordedWindow) => string): void {
  const window = step.desktopElement?.window ?? step.window;
  if (!window) return;
  if (step.action === 'keys') {
    if (step.secret) add('comment', { text: PASSWORD_NOTE });
    else if (step.keys) add('sendkeys', { window: `$${windowVariable(window)}$`, keys: step.keys });
    return;
  }
  if (step.action === 'scroll' || step.action === 'drag') {
    // Pixels from the window's corner: the mouse command brings the window to the front and counts from there.
    const at = (value: number | null | undefined) => String(Math.round(value ?? 0));
    if (step.action === 'scroll') {
      const amount = Math.round((step.amount ?? 0) * 100) / 100;
      if (amount !== 0) add('mouse', { window: `$${windowVariable(window)}$`, action: 'scroll', amount: String(amount), x: at(step.x), y: at(step.y) });
    } else {
      add('mouse', { window: `$${windowVariable(window)}$`, action: 'drag', x: at(step.x), y: at(step.y), tox: at(step.tox), toy: at(step.toy) });
    }
    return;
  }
  const element = step.desktopElement;
  if (!element ||!['click', 'doubleclick', 'rightclick', 'check', 'uncheck', 'settext', 'select'].includes(step.action)) return;
  const properties = element.properties ?? [];
  const locator = properties.length > 0 ? desktopPropertiesToLocator(properties) : null;
  const formatted = properties.length > 0 ? formatElementProperties(properties) : undefined;
  add('desktop', {
    window: `$${windowVariable(window)}$`,
    action: step.action,
    by: locator?.by ?? element.by,
    target: locator?.target ?? element.target,
    ...(formatted ? { properties: formatted } : {}),
    ...imageParam(step),
    ...(step.action === 'settext' || step.action === 'select' ? { value: step.value ?? '' } : {}),
  });
}

/** `--dompath` and `--properties` of a recorded browser element, as a capture sets them. */
function webElementParams(step: RecordedStep): CommandParams {
  const element = step.element!;
  const properties = element.properties ?? [];
  const fromProperties = properties.length > 0 ? webPropertiesToXPath(properties) : null;
  const formatted = properties.length > 0 ? formatElementProperties(properties) : undefined;
  return {
    dompath: fromProperties ?? element.selector,
    ...(formatted ? { properties: formatted } : {}),
    ...imageParam(step),
  };
}

/** `--image`: the step's screenshot, as a capture sets it. */
function imageParam(step: RecordedStep): CommandParams {
  return step.screenshot ? { image: step.screenshot.imageId } : {};
}

/** A short description of a recording, for the editor's notice ("8 steps on example.com and the desktop"). */
export function describeRecording(steps: readonly RecordedStep[]): string {
  const actions = steps.filter((step) => step.action !== 'open' && step.action !== 'navigate').length;
  const first = steps.find((step) => step.url)?.url;
  let host: string | undefined;
  try {
    host = first ? new URL(first).host : undefined;
  } catch {
    host = undefined;
  }
  const desktop = steps.some((step) => step.source === 'desktop');
  const where = [host, desktop ? 'the desktop' : undefined].filter(Boolean).join(' and ');
  return `${actions} step${actions === 1 ? '' : 's'}${where ? ` on ${where}` : ''}`;
}

// ─── Refining a recording (AI) ─────────────────────────────────────────

/** How an element command finds its element: the web XPath, or the desktop by=target. */
function elementLocator(params: CommandParams): string | null {
  if (params.dompath) return `dompath:${params.dompath.trim()}`;
  if (params.by && params.target) return `${params.by.trim().toLowerCase()}:${params.target.trim()}`;
  return null;
}

function eachCommand(commands: readonly Command[], visit: (command: Command) => void): void {
  for (const command of commands) {
    visit(command);
    if (command.body) eachCommand(command.body, visit);
    for (const clause of command.branches ?? []) eachCommand(clause.body, visit);
  }
}

/**
 * Problems of a refined recording: element locators and object properties that are not in the
 * original. Refining may reorder, group, repeat (loops) and parameterize, but never invent or
 * change how an element is found: those were captured from the live page or window.
 */
export function inventedElements(original: readonly Command[], refined: readonly Command[]): string[] {
  const locators = new Set<string>();
  const properties = new Set<string>();
  eachCommand(original, (command) => {
    const locator = elementLocator(command.params);
    if (locator) locators.add(locator);
    if (command.params.properties) properties.add(command.params.properties.trim());
  });
  const problems: string[] = [];
  eachCommand(refined, (command) => {
    const locator = elementLocator(command.params);
    if (locator && !locators.has(locator)) problems.push(`${command.type} uses an element that was not recorded: ${locator.slice(locator.indexOf(':') + 1).slice(0, 120)}`);
    else if (command.params.properties && !properties.has(command.params.properties.trim())) problems.push(`${command.type} changed the recorded object properties of ${locator ?? 'an element'}`);
  });
  return [...new Set(problems)];
}
