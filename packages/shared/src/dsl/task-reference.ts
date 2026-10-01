/**
 * How `runtask --name` finds the task it calls. Task names are unique within a folder, so the
 * same name can exist in several folders:
 *
 * - `Finance/Invoices/Import` — a folder path and the task name (`/Import` for a task without a folder);
 * - `Import` — the task of that name in the caller's folder, else the only task of that name.
 *
 * Task and folder names cannot contain `/`, so the path is unambiguous.
 */

export interface ReferenceTask {
  id: number;
  name: string;
  folderId: number | null;
}

export interface ReferenceFolder {
  id: number;
  name: string;
  parentFolderId: number | null;
}

export type TaskReferenceResult<T extends ReferenceTask> = { task: T } | { error: string };

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** "Finance/Invoices" for a folder id; "" for no folder. */
export function folderPathOf(folders: readonly ReferenceFolder[], folderId: number | null): string {
  const names: string[] = [];
  const seen = new Set<number>();
  for (let current = folderId; current !== null && !seen.has(current); ) {
    seen.add(current);
    const folder = folders.find((candidate) => candidate.id === current);
    if (!folder) break;
    names.unshift(folder.name);
    current = folder.parentFolderId;
  }
  return names.join('/');
}

/** The full reference of a task: `Finance/Invoices/Import`, or `/Import` without a folder. */
export function taskPath(task: ReferenceTask, folders: readonly ReferenceFolder[]): string {
  return `${folderPathOf(folders, task.folderId)}/${task.name}`;
}

/**
 * What to write in `runtask --name` for a task: its name when no other task has that name, else
 * its full path.
 */
export function taskReferenceFor(task: ReferenceTask, tasks: readonly ReferenceTask[], folders: readonly ReferenceFolder[]): string {
  const namesakes = tasks.filter((candidate) => same(candidate.name, task.name));
  return namesakes.length <= 1 ? task.name : taskPath(task, folders);
}

/** The task a `runtask --name` value refers to, called from a task in `callerFolderId`. */
export function resolveTaskReference<T extends ReferenceTask>(
  reference: string,
  callerFolderId: number | null,
  tasks: readonly T[],
  folders: readonly ReferenceFolder[],
): TaskReferenceResult<T> {
  const text = reference.trim();
  const slash = text.lastIndexOf('/');
  if (slash >= 0) {
    const name = text.slice(slash + 1).trim();
    const path = text.slice(0, slash).split('/').map((part) => part.trim()).filter(Boolean);
    const found = tasks.find((task) => same(task.name, name) && same(folderPathOf(folders, task.folderId), path.join('/')));
    return found ? { task: found } : { error: `No task '${name}' in ${path.length > 0 ? `folder '${path.join('/')}'` : 'the top level (no folder)'}` };
  }

  const namesakes = tasks.filter((task) => same(task.name, text));
  if (namesakes.length === 0) return { error: `No task named '${text}'` };
  if (namesakes.length === 1) return { task: namesakes[0]! };
  const local = namesakes.find((task) => task.folderId === callerFolderId);
  if (local) return { task: local };
  const places = namesakes.map((task) => folderPathOf(folders, task.folderId) || '(no folder)').join(', ');
  return {
    error: `Several tasks are named '${text}' (in ${places}): write the folder path, e.g. --name:"${taskPath(namesakes[0]!, folders)}"`,
  };
}
