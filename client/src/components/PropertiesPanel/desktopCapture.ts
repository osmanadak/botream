import { collectVariables, findNode, insertCommand, isWithin, updateParams, type CapturedDesktopElement, type Command, type OpenWindow } from '@task1/shared';
import { newId } from '@/components/Editor/editorActions';
import { useEditorStore } from '@/store/editorStore';

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** `window --action:open/attach` commands already binding this window, by output name. */
function existingWindowVariable(commands: readonly Command[], program: string | null, title: string): string | null {
  for (const command of commands) {
    const { action, output, path, title: pattern } = command.params;
    if (command.type === 'window' && (action === 'open' || action === 'attach') && output) {
      const samePath = program !== null && path !== undefined && fileName(path).toLowerCase() === program.toLowerCase();
      const sameTitle = program === null && pattern === title;
      if (samePath || sameTitle) return output;
    }
    const nested = [...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)];
    const found = nested.length > 0 ? existingWindowVariable(nested, program, title) : null;
    if (found) return found;
  }
  return null;
}

/** notepad → notepadWindow; "Calculator" → calculatorWindow; unique among the task's variables. */
function variableName(commands: readonly Command[], source: string): string {
  const words = source.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const base =
    words.length === 0
      ? 'app'
      : words
          .slice(0, 3)
          .map((word, index) => (index === 0 ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1)))
          .join('');
  const stem = /^[A-Za-z_]/.test(base) ? `${base}Window` : `app${base}Window`;
  const taken = new Set(collectVariables(commands).map((variable) => variable.name.toLowerCase()));
  let name = stem;
  for (let suffix = 2; taken.has(name.toLowerCase()); suffix++) name = `${stem}${suffix}`;
  return name;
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
 * still empty, points it at a window variable — reusing a matching `window open/attach`, or
 * adding `window --action:attach ... --output:x` before the command. The program name is
 * used when known (portable between machines); store apps are matched by title.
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
      name = variableName(commands, program ? program.replace(/\.exe$/i, '') : element.window.title || element.window.processName);
      const attach: Command = {
        id: newId(),
        type: 'window',
        params: { action: 'attach', ...(program ? { path: program } : { title: element.window.title }), output: name },
      };
      // Before the top-level block that contains the command, so it runs once.
      const rootIndex = commands.findIndex((command) => isWithin(commands, command.id, selectedId));
      next = insertCommand(next, attach, { container: null, index: Math.max(0, rootIndex) });
      added = `window variable $${name}`;
    }
    params.window = `$${name}`;
  }

  setCommands(updateParams(next, selectedId, params), selectedId);
  return added;
}
