import { readFileSync } from 'node:fs';
import { analyzeDsl, parseDsl, type Command, type DslDiagnostic } from '@botream/shared';

export function readFixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

/** Deterministic ids (`n1`, `n2`, …) so trees can be compared. */
export function sequentialIds(): () => string {
  let next = 0;
  return () => `n${++next}`;
}

/** Tree without ids and line numbers — what must survive a serialize/parse round trip. */
export function shape(commands: readonly Command[]): unknown {
  return commands.map((command) => ({
    type: command.type,
    params: command.params,
    ...(command.body ? { body: shape(command.body) } : {}),
    ...(command.branches
      ? { branches: command.branches.map((clause) => ({ type: clause.type, params: clause.params, body: shape(clause.body) })) }
      : {}),
  }));
}

export function parse(source: string): Command[] {
  const result = parseDsl(source, { createId: sequentialIds() });
  return result.commands;
}

export function codes(diagnostics: readonly DslDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

/** Diagnostics for a DSL snippet after full validation. */
export function analyze(source: string): DslDiagnostic[] {
  return analyzeDsl(source, { createId: sequentialIds() }).diagnostics;
}
