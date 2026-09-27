import {
  collectVariables,
  findNode,
  updateParams,
  type CaptureWindow,
  type CapturedDesktopElement,
  type Command,
  type OpenWindow,
} from '@task1/shared';
import { insertDeclaration, newId } from '@/components/Editor/editorActions';
import { nextNumberedName } from '@/components/Variables/variableNames';
import { useEditorStore } from '@/store/editorStore';

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * A window variable already describing this window, by name: `set --type:window` or
 * `window --action:open/attach --output:x` with the same program (or, for store apps, title).
 */
function existingWindowVariable(commands: readonly Command[], program: string | null, title: string): string | null {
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
 * Title and path of the window a `--window:$name` reference points to — from its
 * `set --type:window` declaration or its `window --action:open/attach --output` — so the agent
 * can bring it to the front when a capture starts. Parts that hold variables are left out.
 */
export function captureWindowFor(commands: readonly Command[], reference: string | undefined): CaptureWindow | undefined {
  const name = reference?.trim().match(/^\$([A-Za-z_][A-Za-z0-9_]*)$/)?.[1];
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
  const literal = (value: string | undefined) => (value && !value.includes('$') ? value : undefined);
  const title = literal(declaration.params.title);
  const path = literal(declaration.params.path);
  return title || path ? { ...(title ? { title } : {}), ...(path ? { path } : {}) } : undefined;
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

/**
 * Applies a desktop capture to the selected command: sets --by/--target and, when --window is
 * still empty, points it at a window variable — reusing a matching one, or declaring
 * `set --name:windowN --type:window` at the top of the task. The program name is used when
 * known (portable between machines); store apps are matched by title.
 * Returns what was added, for the confirmation message.
 */
export function applyDesktopCapture(element: CapturedDesktopElement): string | null {
  const { commands, selectedId, setCommands } = useEditorStore.getState();
  if (!selectedId) return null;
  const found = findNode(commands, selectedId);
  if (!found) return null;

  const params: Record<string, string> = { ...found.node.params, by: element.by, target: element.target };
  let next: Command[] = commands.slice();
  let added: string | null = null;

  if (!params.window) {
    const program = element.window.path ? fileName(element.window.path) : null;
    let name = existingWindowVariable(commands, program, element.window.title);
    if (!name) {
      name = nextNumberedName('window', collectVariables(commands));
      const declaration: Command = {
        id: newId(),
        type: 'set',
        params: { name, type: 'window', ...(program ? { path: program } : { title: element.window.title }) },
      };
      next = insertDeclaration(next, declaration);
      added = `window variable $${name}`;
    }
    params.window = `$${name}`;
  }

  setCommands(updateParams(next, selectedId, params), selectedId);
  return added;
}
