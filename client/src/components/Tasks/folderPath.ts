import type { FolderDto } from '@task1/shared';

/** "Finance / Invoices / 2026" for a folder id; null for no folder (or an unknown one). */
export function folderPath(folders: readonly FolderDto[], id: number | null): string | null {
  const names: string[] = [];
  const seen = new Set<number>();
  for (let current = id; current !== null && !seen.has(current); ) {
    seen.add(current);
    const folder = folders.find((candidate) => candidate.id === current);
    if (!folder) break;
    names.unshift(folder.name);
    current = folder.parentFolderId;
  }
  return names.length > 0 ? names.join(' / ') : null;
}
