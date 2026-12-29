import { describe, expect, it } from 'vitest';
import { resolveTaskReference, taskPath, taskReferenceFor } from '@botream/shared';

const folders = [
  { id: 1, name: 'Finance', parentFolderId: null },
  { id: 2, name: 'Invoices', parentFolderId: 1 },
  { id: 3, name: 'HR', parentFolderId: null },
];
const tasks = [
  { id: 10, name: 'Import', folderId: 2 },
  { id: 11, name: 'Import', folderId: 3 },
  { id: 12, name: 'Report', folderId: null },
  { id: 13, name: 'Import', folderId: null },
];
const found = (reference: string, callerFolderId: number | null) => {
  const result = resolveTaskReference(reference, callerFolderId, tasks, folders);
  return 'task' in result ? result.task.id : result.error;
};

describe('runtask task references', () => {
  it('builds folder paths and the shortest unambiguous reference', () => {
    expect(taskPath(tasks[0]!, folders)).toBe('Finance/Invoices/Import');
    expect(taskPath(tasks[2]!, folders)).toBe('/Report');
    expect(taskReferenceFor(tasks[2]!, tasks, folders)).toBe('Report');
    expect(taskReferenceFor(tasks[1]!, tasks, folders)).toBe('HR/Import');
  });

  it('resolves paths, names in the caller folder and unique names', () => {
    expect(found('Finance/Invoices/Import', null)).toBe(10);
    expect(found('hr/import', null)).toBe(11);
    expect(found('/Import', 2)).toBe(13);
    expect(found('Import', 3)).toBe(11);
    expect(found('Report', 2)).toBe(12);
  });

  it('explains missing and ambiguous references', () => {
    expect(found('Import', 1)).toContain("Several tasks are named 'Import'");
    expect(found('Nope', null)).toBe("No task named 'Nope'");
    expect(found('Finance/Report', null)).toBe("No task 'Report' in folder 'Finance'");
  });
});
