/** 1-based source position. `endColumn` is exclusive. */
export interface SourceSpan {
  line: number;
  column: number;
  endColumn: number;
}

export type DiagnosticSeverity = 'error' | 'warning';

export interface DslDiagnostic extends SourceSpan {
  severity: DiagnosticSeverity;
  /** Stable machine-readable code, e.g. `unknown-command`. */
  code: string;
  message: string;
  /** Command the diagnostic belongs to, when known (lets the blocks editor highlight it). */
  commandId?: string;
  /** Param the diagnostic belongs to, when relevant. */
  param?: string;
}

export function hasErrors(diagnostics: readonly DslDiagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

export function sortDiagnostics(diagnostics: DslDiagnostic[]): DslDiagnostic[] {
  return diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
}

/**
 * Edit distance where swapping two adjacent characters counts as one edit
 * (optimal string alignment), so typos like `lgo` → `log` are close matches.
 */
function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const at = (i: number, j: number): number => rows[i]![j]!;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let distance = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        distance = Math.min(distance, at(i - 2, j - 2) + 1);
      }
      rows[i]![j] = distance;
    }
  }
  return at(a.length, b.length);
}

/** Closest candidate within a small edit distance, compared case-insensitively. */
export function suggest(input: string, candidates: readonly string[]): string | undefined {
  const needle = input.toLowerCase();
  let best: { candidate: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = editDistance(needle, candidate.toLowerCase());
    if (distance <= Math.max(1, Math.floor(candidate.length / 3)) && (!best || distance < best.distance)) {
      best = { candidate, distance };
    }
  }
  return best?.candidate;
}

export function didYouMean(input: string, candidates: readonly string[]): string {
  const match = suggest(input, candidates);
  return match ? ` Did you mean '${match}'?` : '';
}
