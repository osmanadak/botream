import type { RecordedWebStep } from '../schemas/capture-schemas.js';
import type { Command, CommandParams } from '../types/commands.js';
import { formatElementProperties, webPropertiesToXPath } from './element-properties.js';

export interface RecordingOptions {
  /** Variable that holds the page: `browser --action:open --output:<name>`, then `--browser:$name$`. */
  browserVariable: string;
  createId: () => string;
}

/**
 * The commands a web recording becomes: `browser --action:open` for the first page, a `capture`
 * per click, text, choice, check and submit, `browser --action:navigate` for addresses typed in.
 * Elements get the object properties the recorder read, so the selector is the one a capture
 * would give and fallback locators work later.
 */
export function recordingToCommands(steps: readonly RecordedWebStep[], options: RecordingOptions): Command[] {
  const { browserVariable, createId } = options;
  const page = `$${browserVariable}$`;
  const commands: Command[] = [];
  const add = (type: Command['type'], params: CommandParams) => commands.push({ id: createId(), type, params });

  for (const step of steps) {
    switch (step.action) {
      case 'open':
        if (step.url) add('browser', { action: 'open', url: step.url, output: browserVariable });
        break;
      case 'navigate':
        if (step.url) add('browser', { browser: page, action: 'navigate', url: step.url });
        break;
      default: {
        if (!step.element) break;
        const params: CommandParams = { browser: page, action: step.action, ...elementParams(step) };
        if (step.action === 'settext') {
          if (step.secret) {
            add('comment', { text: 'Enter the password here: keep it in a vault and use a credential variable ($cred.Password$)' });
            params.value = '';
          } else {
            params.value = step.value ?? '';
          }
        } else if (step.action === 'select') {
          params.value = step.value ?? '';
        }
        add('capture', params);
      }
    }
  }
  return commands;
}

/** `--dompath` and `--properties` of a recorded element, as a capture sets them. */
function elementParams(step: RecordedWebStep): CommandParams {
  const element = step.element!;
  const properties = element.properties ?? [];
  const fromProperties = properties.length > 0 ? webPropertiesToXPath(properties) : null;
  return {
    dompath: fromProperties ?? element.selector,
    ...(properties.length > 0 ? { properties: formatElementProperties(properties) } : {}),
  };
}

/** A short description of a recording, for the editor's notice ("8 steps on example.com"). */
export function describeRecording(steps: readonly RecordedWebStep[]): string {
  const actions = steps.filter((step) => step.action !== 'open' && step.action !== 'navigate').length;
  const first = steps.find((step) => step.url)?.url;
  let host: string | undefined;
  try {
    host = first ? new URL(first).host : undefined;
  } catch {
    host = undefined;
  }
  return `${actions} step${actions === 1 ? '' : 's'}${host ? ` on ${host}` : ''}`;
}
