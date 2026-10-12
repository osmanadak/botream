import type { Command, CommandClause, CommandParams } from '../types/commands.js';
import type { ElementKind } from './element-properties.js';

/**
 * Screen conditions: `if`/`elseif --type:elementexists|elementnotexists` (web),
 * `desktopelementexists|desktopelementnotexists` and `imageexists|imagenotexists`, each with an
 * optional `--timeout` (seconds to wait for the state before deciding).
 *
 * Agents with {@link SCREEN_CONDITIONS_CAPABILITY} evaluate them themselves. For older agents the
 * server rewrites them at dispatch ({@link withScreenConditionCommands}) into commands every agent
 * knows: a `wait` (or `image --action:exists`) into a hidden variable, then `if --type:boolean`.
 */
export const SCREEN_CONDITIONS_CAPABILITY = 'screen-conditions';

export const SCREEN_CONDITION_TYPES = [
  'elementexists',
  'elementnotexists',
  'desktopelementexists',
  'desktopelementnotexists',
  'imageexists',
  'imagenotexists',
] as const;

/** Condition types that check a captured element: they get fallback locators at dispatch. */
export const ELEMENT_CONDITIONS: Readonly<Record<string, ElementKind>> = {
  elementexists: 'web',
  elementnotexists: 'web',
  desktopelementexists: 'desktop',
  desktopelementnotexists: 'desktop',
};

export function isScreenCondition(type: string | undefined): boolean {
  return type !== undefined && (SCREEN_CONDITION_TYPES as readonly string[]).includes(type);
}

/**
 * The picture id (a capture image) a command or clause looks for, for the pictures sent with a
 * run: `image --image`, `wait --type:image|imagegone` and `if/elseif --type:imageexists|imagenotexists`.
 */
export function screenPictureOf(node: Pick<Command, 'params'> & { type: string }): string | undefined {
  const usesPicture =
    node.type === 'image' ||
    (node.type === 'wait' && (node.params.type === 'image' || node.params.type === 'imagegone')) ||
    ((node.type === 'if' || node.type === 'elseif') && (node.params.type === 'imageexists' || node.params.type === 'imagenotexists'));
  const image = usesPicture ? node.params.image?.trim() : undefined;
  return image && /^[0-9a-f-]{36}$/i.test(image) ? image.toLowerCase() : undefined;
}

/** A timeout of 0 (or none): check once, now. */
function checksNow(timeout: string | undefined): boolean {
  const text = timeout?.trim() ?? '';
  return text === '' || (/^\d+(\.\d+)?$/.test(text) && Number(text) === 0);
}

interface ConditionCheck {
  /** The command that leaves true/false in the variable. */
  command: (variable: string) => Pick<Command, 'type' | 'params'>;
  /** The variable holds the opposite of the condition. */
  negate: boolean;
}

/**
 * How older agents check a screen condition with commands they know, or null when they cannot
 * (a picture that must disappear within a time: only the new agent waits for that).
 */
function checkFor(params: CommandParams): ConditionCheck | null {
  const { type, timeout, ...target } = params;
  const seconds = timeout?.trim() || '0';
  const wait = (waitType: string, waitSeconds: string) => (variable: string) => ({
    type: 'wait' as const,
    params: { type: waitType, ...target, timeout: waitSeconds, output: variable },
  });
  switch (type) {
    // A web wait with timeout 0 would wait without limit: "now" is a short look.
    case 'elementexists':
      return { command: wait('element', checksNow(timeout) ? '0.1' : seconds), negate: false };
    case 'elementnotexists':
      return { command: wait('elementgone', checksNow(timeout) ? '0.1' : seconds), negate: false };
    case 'desktopelementexists':
      return { command: wait('desktopelement', seconds), negate: false };
    case 'desktopelementnotexists':
      return { command: wait('desktopelementgone', seconds), negate: false };
    case 'imageexists':
    case 'imagenotexists': {
      if (type === 'imagenotexists' && !checksNow(timeout)) return null;
      const picture = (variable: string) => ({
        type: 'image' as const,
        params: { action: 'exists', ...target, timeout: type === 'imageexists' ? seconds : '0', output: variable },
      });
      return { command: picture, negate: type === 'imagenotexists' };
    }
    default:
      return null;
  }
}

/**
 * The tree for agents without {@link SCREEN_CONDITIONS_CAPABILITY}: each screen condition becomes
 * a check into a hidden variable followed by `if --type:boolean` on it. An `elseif` with a screen
 * condition becomes `else` holding the check and a nested `if` (with the remaining clauses), so
 * the check only runs when the earlier conditions were false. Generated commands keep the line of
 * the condition. A condition older agents cannot express stays as it is (see
 * {@link screenConditionNeedingNewAgent}). Only for dispatch; apply after withFallbackLocators.
 */
export function withScreenConditionCommands(commands: readonly Command[]): Command[] {
  let counter = 0;

  const convertList = (list: readonly Command[]): Command[] => list.flatMap(convert);

  const withBodies = (clause: CommandClause): CommandClause => ({ ...clause, body: convertList(clause.body) });

  const convert = (command: Command): Command[] => {
    if (command.type !== 'if') {
      return [
        {
          ...command,
          ...(command.body ? { body: convertList(command.body) } : {}),
          ...(command.branches ? { branches: command.branches.map(withBodies) } : {}),
        },
      ];
    }
    const branches = command.branches ?? [];
    const split = branches.findIndex((clause) => clause.type === 'elseif' && isScreenCondition(clause.params.type) && checkFor(clause.params) !== null);
    let head: Command = {
      ...command,
      ...(command.body ? { body: convertList(command.body) } : {}),
      ...(command.branches ? { branches: branches.map(withBodies) } : {}),
    };
    if (split >= 0) {
      const clause = branches[split]!;
      const nested: Command = {
        id: clause.id,
        type: 'if',
        params: clause.params,
        ...(clause.line !== undefined ? { line: clause.line } : {}),
        body: clause.body,
        branches: branches.slice(split + 1),
      };
      head = {
        ...head,
        branches: [
          ...branches.slice(0, split).map(withBodies),
          { id: `${clause.id}-else`, type: 'else', params: {}, ...(clause.line !== undefined ? { line: clause.line } : {}), body: convert(nested) },
        ],
      };
    }
    const check = isScreenCondition(head.params.type) ? checkFor(head.params) : null;
    if (!check) return [head];
    const variable = `_botreamCondition${++counter}`;
    const { type, params } = check.command(variable);
    return [
      { id: `${command.id}-check`, type, params, ...(command.line !== undefined ? { line: command.line } : {}) },
      { ...head, params: { type: 'boolean', value: `$${variable}$`, is: check.negate ? 'false' : 'true' } },
    ];
  };

  return convertList(commands);
}

/**
 * The first screen condition older agents cannot run even after {@link withScreenConditionCommands}
 * (`imagenotexists` with a `--timeout`), in words, or null. Disabled commands are ignored.
 */
export function screenConditionNeedingNewAgent(commands: readonly Command[]): string | null {
  for (const command of commands) {
    if (command.disabled) continue;
    const nodes: { type: string; params: CommandParams; line?: number }[] = [command, ...(command.branches ?? [])];
    for (const node of nodes) {
      if ((node.type === 'if' || node.type === 'elseif') && isScreenCondition(node.params.type) && checkFor(node.params) === null) {
        return `${node.type} --type:${node.params.type} with --timeout${node.line ? ` on line ${node.line}` : ''}`;
      }
    }
    const inner = screenConditionNeedingNewAgent([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
    if (inner) return inner;
  }
  return null;
}
