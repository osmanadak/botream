import type { ClauseName, Command, CommandName, CommandParams, SessionKind } from '../types/commands.js';
import type { VariableType } from '../types/enums.js';
import { VARIABLE_TYPES } from '../constants/index.js';
import { getSpecParams, specFor } from './command-definitions.js';

export interface DeclaredVariable {
  name: string;
  /** Known type, when it can be inferred from the declaration. */
  type?: VariableType;
  /** Where the variable comes from, e.g. "set", "input", "loop", "browser output". */
  source: string;
  /** Command that first declares the variable (absent for built-ins such as $error). */
  commandId?: string;
}

const LOOP_VARIABLE_TYPES: Partial<Record<string, VariableType>> = {
  range: 'number',
  excelrows: 'record',
  eachfile: 'record',
  eachfolder: 'record',
};

/** Known type of a command's --output. */
function outputType(command: Command): VariableType | undefined {
  if (command.type === 'restapi') return 'record';
  if (command.type === 'browser' && command.params.action === 'open') return 'browser';
  if (command.type === 'window' && (command.params.action === 'open' || command.params.action === 'attach')) return 'window';
  return undefined;
}

function asVariableType(value: string | undefined): VariableType | undefined {
  return value && (VARIABLE_TYPES as readonly string[]).includes(value) ? (value as VariableType) : undefined;
}

/**
 * Every variable a task declares, in first-seen order: `set`, `input`/`output`, loop variables,
 * `--output` targets, `runtask` output mappings (`--xTo:var`) and the built-in `$error`.
 */
export function collectVariables(commands: readonly Command[]): DeclaredVariable[] {
  const found = new Map<string, DeclaredVariable>();
  const add = (name: string | undefined, source: string, type?: VariableType, commandId?: string) => {
    if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
    const existing = found.get(name);
    if (!existing) found.set(name, { name, source, ...(type ? { type } : {}), ...(commandId ? { commandId } : {}) });
    else if (!existing.type && type) existing.type = type;
  };

  const visit = (list: readonly Command[]): void => {
    for (const command of list) {
      const p = command.params;
      switch (command.type) {
        case 'set':
          add(p.name, 'set', asVariableType(p.type), command.id);
          break;
        case 'input':
        case 'output':
          add(p.name, command.type, asVariableType(p.type), command.id);
          break;
        case 'loop':
          add(p.variable, 'loop', p.type ? LOOP_VARIABLE_TYPES[p.type] : undefined, command.id);
          break;
        case 'runtask':
          for (const [key, value] of Object.entries(p)) {
            if (key.endsWith('To') && key.length > 2) add(value, 'runtask output', undefined, command.id);
          }
          break;
      }
      if (p.output) add(p.output, `${command.type} output`, outputType(command), command.id);
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) {
        if (clause.type === 'catch') {
          add(clause.params.errormessage, 'catch', 'string', clause.id);
          add(clause.params.errorline, 'catch', 'number', clause.id);
        }
        visit(clause.body);
      }
    }
  };

  visit(commands);
  add('error', 'catch (built-in)', 'record');
  return [...found.values()];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Renames a variable everywhere in a task: params that name a variable (`set --name`,
 * `--output`, loop `--variable`, catch targets, `runtask --xTo`) when they equal the old name,
 * and every `$old` reference in other values — `$old.Property` included, `$older` not. Names
 * are matched case-insensitively, as the agent resolves them. Returns new command objects;
 * the input is not modified.
 */
export function renameVariable(commands: readonly Command[], oldName: string, newName: string): Command[] {
  const reference = new RegExp(`\\$${escapeRegExp(oldName)}(?![A-Za-z0-9_])`, 'gi');
  const same = (value: string) => value.toLowerCase() === oldName.toLowerCase();

  const renameParams = (type: CommandName | ClauseName, params: CommandParams): CommandParams => {
    const spec = specFor(type);
    const discriminator = spec.discriminator?.param;
    const definitions = getSpecParams(spec, discriminator ? params[discriminator] : undefined);
    const kinds = new Map(definitions.map((param) => [param.name, param.kind]));
    // Source code (javascript --code) is not DSL text: its `$` belongs to the script.
    const code = new Set(definitions.filter((param) => param.language).map((param) => param.name));
    const next: CommandParams = {};
    for (const [key, value] of Object.entries(params)) {
      if (code.has(key)) {
        next[key] = value;
        continue;
      }
      // runtask maps callee outputs with --<output>To:<variable>.
      const namesVariable = kinds.get(key) === 'identifier' || (type === 'runtask' && !kinds.has(key) && key.endsWith('To') && key.length > 2);
      next[key] = namesVariable ? (same(value) ? newName : value) : value.replace(reference, () => `$${newName}`);
    }
    return next;
  };

  const visit = (list: readonly Command[]): Command[] =>
    list.map((command) => ({
      ...command,
      params: renameParams(command.type, command.params),
      ...(command.body ? { body: visit(command.body) } : {}),
      ...(command.branches
        ? { branches: command.branches.map((clause) => ({ ...clause, params: renameParams(clause.type, clause.params), body: visit(clause.body) })) }
        : {}),
    }));

  return visit(commands);
}

/** Session names opened in a task by `open` (excel, xml), `create` (xml) or `connect` (database), in first-seen order. */
export function collectSessions(commands: readonly Command[], kind: SessionKind): string[] {
  const names = new Set<string>();
  const visit = (list: readonly Command[]): void => {
    for (const command of list) {
      const { action, session } = command.params;
      if (command.type === kind && (action === 'open' || action === 'create' || action === 'connect') && session) names.add(session);
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) visit(clause.body);
    }
  };
  visit(commands);
  return [...names];
}