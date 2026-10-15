import type { COMMAND_NAMES, CLAUSE_NAMES } from '../dsl/command-definitions.js';
import type { CommandCategory, VariableType } from './enums.js';

/** Executable command names (everything that can appear in the command palette). */
export type CommandName = (typeof COMMAND_NAMES)[number];

/** Clause headers that continue a block: `elseif`/`else` for `if`, `catch`/`finally` for `try`, `case`/`default` for `switch`. */
export type ClauseName = (typeof CLAUSE_NAMES)[number];

/**
 * Parameter values are kept exactly as written after unquoting (`--name:value` → "value").
 * Typing and variable interpolation happen at execution time in the agent.
 */
export type CommandParams = Record<string, string>;

/** A clause of a block command (e.g. the `else` part of an `if`). */
export interface CommandClause {
  id: string;
  type: ClauseName;
  params: CommandParams;
  /** 1-based line in the canonical DSL text. */
  line?: number;
  body: Command[];
  /** Set at dispatch only: the params holding formulas (`=…`), which the agent calculates. See dsl/formulas.ts. */
  formulas?: string[];
}

/**
 * A node of the JSON command model — the source of truth for a task.
 * Block commands (`if`, `loop`, `try`) hold nested commands in `body`;
 * `if` may have `elseif`/`else` branches and `try` has a `catch` and/or `finally` branch.
 * End markers (`endif`, `endloop`, `endtry`) are implicit.
 */
export interface Command {
  id: string;
  type: CommandName;
  params: CommandParams;
  /** 1-based line in the canonical DSL text. */
  line?: number;
  /**
   * Skipped when the task runs (a block together with everything inside it) and not validated.
   * Written as `--disabled:true` at the end of the DSL line.
   */
  disabled?: boolean;
  body?: Command[];
  branches?: CommandClause[];
  /** Set at dispatch only: the params holding formulas (`=…`), which the agent calculates. See dsl/formulas.ts. */
  formulas?: string[];
}

// ─── Command definitions (drive validation, the palette and the properties panel) ───

export type ParamKind =
  /** Free text; may contain `$variable` interpolation. */
  | 'string'
  /** Numeric literal or `$variable`. */
  | 'number'
  /** `true`/`false` or `$variable`. */
  | 'boolean'
  /** One of `values` (literal only). */
  | 'enum'
  /** A variable name without `$`, e.g. `--output:result`. */
  | 'identifier'
  /** A variable reference with `$`, e.g. `--list:$items`. */
  | 'variable'
  /** A condition expression, e.g. `$count>5 and $ok`. */
  | 'expression'
  /** Any literal or variable reference. */
  | 'value'
  /** Text with special keys in brackets, e.g. `Hello[ENTER]`, `[CTRL+A]` (see dsl/keys.ts). */
  | 'keys';

/** Commands whose open/connect action names a session that later commands refer to. */
export type SessionKind = 'excel' | 'xml' | 'database' | 'sap';

export interface ParamDefinition {
  name: string;
  kind: ParamKind;
  required?: boolean;
  /** Allowed values for `enum` params. */
  values?: readonly string[];
  /** Value used by the agent when the param is omitted. */
  default?: string;
  /** The value is a path on the agent machine; editors offer a Browse button. */
  pathType?: 'file' | 'folder';
  /** The command writes this file, so it need not exist yet: the Browse dialog asks for a folder and a file name. */
  newFile?: boolean;
  /**
   * Editors offer a picker: `task` chooses another task (`runtask --name`), `webElement`
   * captures a selector by clicking the element in Chrome (through the agent and extension),
   * `desktopElement` captures --by/--target with the agent's desktop picker, `window` fills
   * --title/--path from the windows open on the agent machine, `windowVariable` suggests the
   * task's window variables and creates a new one from an open window, `screenRegion` is a window
   * variable plus marking an area on the agent's screen (fills --x/--y/--width/--height), `screenPoint` clicks a
   * point on the agent's screen (fills this param and its partner: --x/--y or --tox/--toy), `vault`/`vaultCredential`
   * suggest the vaults (and their credentials) the user can use. `webProperties`/`desktopProperties`
   * edit the object properties of a captured element (see dsl/element-properties.ts). `screenImage`
   * marks an area on the agent's screen and keeps its picture (the param gets the picture's id).
   * `webAnchor`/`desktopAnchor` capture a nearby element into --anchor (its selector only).
   * `webExtract` edits the columns of `capture --action:extract` (and opens the extraction wizard).
   * `tableColumn` suggests the columns of the data tables named by {@link columnsOf} (when the task
   * shows them); `aggregates` edits `datatable --action:groupby --aggregates` as rows (name, function, column).
   */
  picker?:
    | 'task'
    | 'webElement'
    | 'desktopElement'
    | 'webAnchor'
    | 'desktopAnchor'
    | 'window'
    | 'windowVariable'
    | 'screenRegion'
    | 'screenPoint'
    | 'screenImage'
    | 'sapElement'
    | 'vault'
    | 'vaultCredential'
    | 'queue'
    | 'businessUnit'
    | 'webProperties'
    | 'desktopProperties'
    | 'humanTaskForm'
    | 'webExtract'
    | 'duration'
    | 'outcomes'
    | 'assignee'
    | 'tableColumn'
    | 'aggregates';
  /**
   * For `picker: 'tableColumn'` and `'aggregates'`: the params naming the data tables whose columns
   * are suggested (`name` for a table variable without `$`, or a `$table$` reference such as `with`).
   */
  columnsOf?: readonly string[];
  /** For `picker: 'tableColumn'`: the value is several columns, comma separated (e.g. `Email, Name`). */
  multiple?: boolean;
  /**
   * Another param's editor sets this one (e.g. humantask --required, edited with the --fields
   * form): editors do not show it as a field of its own. Documentation still lists it.
   */
  managedBy?: string;
  /** Kept for editors only (e.g. the id of a capture screenshot); the properties panel does not show it as a field. */
  hidden?: boolean;
  /** Optional, but editors show it with the required fields instead of under the optional settings. */
  primary?: boolean;
  /** The value names a session opened earlier by this command (excel/xml open, database connect); editors suggest the names. */
  session?: SessionKind;
  /**
   * Values editors offer in a list (e.g. the properties an element has). Unlike `enum` values
   * they are not enforced: another value or a `$variable` is still accepted.
   */
  suggestions?: readonly ParamSuggestion[];
  /** The value is source code in this language, taken as written (no `$variable` interpolation); editors show a code editor. */
  language?: 'javascript';
  /**
   * The text is taken as written even when it starts with `=` (e.g. an Excel formula for
   * `excel --action:writeformula`, a comment): it is never a Botream formula (see dsl/formulas.ts).
   */
  literal?: boolean;
  /**
   * The type of variable the value usually is (e.g. the left side of `if --type:number`): editors
   * list variables of this type first and create new ones with it.
   */
  variableType?: VariableType;
  /** A password typed into the task: editors show it hidden (it is still plain text in the task). */
  secret?: boolean;
  description?: string;
}

export interface ParamSuggestion {
  value: string;
  description?: string;
}

export interface CommandVariant {
  description?: string;
  params: readonly ParamDefinition[];
  /**
   * Common params of the command that do not apply to this variant (e.g. the object properties of
   * one element for `capture --action:extract`, which reads many): not accepted and not shown.
   */
  excludes?: readonly string[];
}

export type CommandKind = 'simple' | 'block';

/** A param (`--action`, `--type`) that selects which other params apply. */
export interface DiscriminatorDefinition {
  param: string;
  /** When false the discriminator may be omitted (e.g. `set` re-assigning an existing variable). */
  required: boolean;
  variants: Readonly<Record<string, CommandVariant>>;
  /** Extra params accepted when an optional discriminator is omitted. */
  whenOmitted?: CommandVariant;
  /** How editors label the "omitted" choice (e.g. "Expression" for `if`). */
  omittedLabel?: string;
}

/** What a command or clause accepts; shared by validation and editors. */
export interface ParamSpec {
  /** Params valid for every variant. */
  params: readonly ParamDefinition[];
  /** Present when params depend on `--action` or `--type`. */
  discriminator?: DiscriminatorDefinition;
  /** Accepts params not listed in the definition (`runtask` input/output mappings). */
  allowsExtraParams?: boolean;
  /** At least one of these params must be present (e.g. `delay`). */
  requiresOneOf?: readonly string[];
}

export interface CommandDefinition extends ParamSpec {
  name: CommandName;
  category: CommandCategory;
  kind: CommandKind;
  description: string;
  /** Clauses this block command accepts, in the order they must appear. */
  clauses?: readonly ClauseName[];
  /** At least one of these clauses must be present (`try` needs `catch` or `finally`). */
  requiresOneClauseOf?: readonly ClauseName[];
  /**
   * The commands go in the clauses only (switch: case and default sections); the block's own body
   * stays empty and editors offer no place for commands there.
   */
  sectionsOnly?: boolean;
  /**
   * Replaced by other commands (named here): tasks that use it still run and edit as before, but
   * editors and the AI do not offer it for new commands.
   */
  supersededBy?: readonly CommandName[];
}

export interface ClauseDefinition extends ParamSpec {
  name: ClauseName;
  /** The block command this clause belongs to. */
  parent: CommandName;
  /** May appear more than once (`elseif`). */
  repeatable: boolean;
  /** Must be present (no clause needs this today; see CommandDefinition.requiresOneClauseOf). */
  required: boolean;
}
