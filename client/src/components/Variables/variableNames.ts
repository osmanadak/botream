import type { DeclaredVariable } from '@botream/shared';

/** The first free name of the form stem1, stem2, … (e.g. window1). */
export function nextNumberedName(stem: string, existing: readonly DeclaredVariable[]): string {
  const taken = new Set(existing.map((variable) => variable.name.toLowerCase()));
  let index = 1;
  while (taken.has(`${stem}${index}`.toLowerCase())) index++;
  return `${stem}${index}`;
}
