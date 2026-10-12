import type {
  Command,
  CommandClause,
  CommandDefinition,
  CommandParams,
  ParamDefinition,
  ParamSpec,
} from '../types/commands.js';
import { CLAUSE_DEFINITIONS, COMMAND_DEFINITIONS, getSpecParams, isClauseName, isCommandName } from './command-definitions.js';
import { didYouMean, sortDiagnostics, type DslDiagnostic, type SourceSpan } from './diagnostics.js';
import { parseKeySequence } from './keys.js';
import { parseDsl, type ParseOptions, type ParseResult, type SourceMap } from './parser.js';
import { codeParamNames, findOpenReferences, isVariableReference, VARIABLE_REFERENCE_PATTERN } from './references.js';
import { checkTypedValue, NUMBER_LITERAL } from './values.js';
import { collectVariables, RESERVED_VARIABLE_NAMES } from './variables.js';

export { VARIABLE_REFERENCE_PATTERN };
export const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Commands that may precede `input`/`output` declarations. */
const ALLOWED_BEFORE_DECLARATIONS = new Set(['comment', 'input', 'output']);

export interface ValidateOptions {
  /** Source positions from `parseDsl`; without it diagnostics use `command.line` and column 1. */
  sourceMap?: SourceMap;
}

interface Scope {
  loopDepth: number;
  /** catch sections around the command (a bare 'throw' re-throws there). */
  catchDepth: number;
}

class CommandValidator {
  readonly diagnostics: DslDiagnostic[] = [];

  /**
   * @param variableNames lower-cased names of the task's variables; `$name` without the closing
   *   `$` is reported only for these, so other text with a dollar sign (`US$`, `$5`) stays quiet.
   */
  constructor(
    private readonly sourceMap: SourceMap | undefined,
    private readonly variableNames: ReadonlySet<string>,
    /** Lower-cased names a `browser --action:open --output` fills (anywhere in the task). */
    private readonly openedBrowsers: ReadonlySet<string> = new Set(),
  ) {}

  validateList(commands: readonly Command[], scope: Scope, isRoot: boolean): void {
    let seenOtherCommand = false;
    const declaredNames = new Map<string, string>();

    for (const command of commands) {
      if (!isCommandName(command.type)) {
        this.report(command, 'unknown-command', `Unknown command '${String(command.type)}'`);
        continue;
      }
      // Disabled commands (and what a disabled block contains) never run, so they are not checked.
      if (command.disabled) continue;
      if (this.sourceMap?.[command.id]?.hasSyntaxError) {
        // The tokenizer already reported this line; its params are incomplete.
        this.validateChildren(command, scope);
        continue;
      }

      if (command.type === 'input' || command.type === 'output') {
        if (!isRoot || seenOtherCommand) {
          this.report(command, 'declaration-position', `'${command.type}' must be declared at the top of the task`);
        }
        const name = command.params.name;
        if (name) {
          const previous = declaredNames.get(name.toLowerCase());
          if (previous) {
            this.report(command, 'duplicate-declaration', `'${name}' is already declared as ${previous}`, 'name');
          }
          declaredNames.set(name.toLowerCase(), command.type);
        }
      } else if (!ALLOWED_BEFORE_DECLARATIONS.has(command.type)) {
        seenOtherCommand = true;
      }

      if ((command.type === 'break' || command.type === 'continue') && scope.loopDepth === 0) {
        this.report(command, 'outside-loop', `'${command.type}' can only be used inside a loop`);
      }
      if (command.type === 'throw' && command.params.message === undefined && scope.catchDepth === 0) {
        this.report(command, 'missing-param', "Set --message (only inside a catch section can 'throw' pass the caught error on without one)", 'message');
      }

      const definition = COMMAND_DEFINITIONS[command.type];
      this.validateParams(command, definition);
      this.validateBrowserReference(command);
      this.validateStructure(command, definition);
      this.validateChildren(command, scope);
    }
  }

  /**
   * `--browser:$x$` needs a page: a variable that only `set --type:browser` declares holds none
   * until a `browser --action:open --output:x` fills it, which fails at run time.
   */
  private validateBrowserReference(command: Command): void {
    if (command.type === 'browser' && command.params.action === 'open') return;
    const name = /^\$([A-Za-z_][A-Za-z0-9_]*)\$$/.exec(command.params.browser?.trim() ?? '')?.[1]?.toLowerCase();
    if (!name || !this.variableNames.has(name) || this.openedBrowsers.has(name)) return;
    this.report(
      command,
      'browser-not-opened',
      `$${name}$ is never opened: no browser --action:open has --output:${name} (a set --type:browser alone holds no page)`,
      'browser',
      'value',
      'warning',
    );
  }

  private validateChildren(command: Command, scope: Scope): void {
    const inner: Scope = { loopDepth: scope.loopDepth + (command.type === 'loop' ? 1 : 0), catchDepth: scope.catchDepth };
    if (command.body) this.validateList(command.body, inner, false);
    for (const clause of command.branches ?? []) {
      if (isClauseName(clause.type)) this.validateClauseParams(clause);
      this.validateList(clause.body, clause.type === 'catch' ? { ...inner, catchDepth: inner.catchDepth + 1 } : inner, false);
    }
  }

  private validateStructure(command: Command, definition: CommandDefinition): void {
    if (definition.kind === 'simple') {
      if ((command.body?.length ?? 0) > 0 || (command.branches?.length ?? 0) > 0) {
        this.report(command, 'unexpected-body', `'${command.type}' cannot contain nested commands`);
      }
      return;
    }

    if (!Array.isArray(command.body) && !definition.sectionsOnly) {
      this.report(command, 'missing-body', `'${command.type}' block is missing its body`);
    }

    const allowed = definition.clauses ?? [];
    const branches = command.branches ?? [];
    let lastIndex = -1;
    const counts = new Map<string, number>();

    for (const clause of branches) {
      const index = allowed.indexOf(clause.type);
      if (index === -1) {
        this.report(clause, 'unexpected-clause', `'${clause.type}' is not allowed in '${command.type}'`);
        continue;
      }
      const clauseDefinition = CLAUSE_DEFINITIONS[clause.type];
      const count = (counts.get(clause.type) ?? 0) + 1;
      counts.set(clause.type, count);
      if (!clauseDefinition.repeatable && count > 1) {
        this.report(clause, 'duplicate-clause', `'${command.type}' can only have one '${clause.type}'`);
      } else if (index < lastIndex) {
        this.report(clause, 'clause-order', `'${clause.type}' cannot come after '${allowed[lastIndex]}'`);
      }
      lastIndex = Math.max(lastIndex, index);
    }

    for (const clauseName of allowed) {
      if (CLAUSE_DEFINITIONS[clauseName].required && !counts.has(clauseName)) {
        this.report(command, 'missing-clause', `'${command.type}' block requires a '${clauseName}' section`);
      }
    }
    const oneOf = definition.requiresOneClauseOf;
    if (oneOf && !oneOf.some((clauseName) => counts.has(clauseName))) {
      this.report(command, 'missing-clause', `'${command.type}' block requires a ${oneOf.map((name) => `'${name}'`).join(' or ')} section`);
    }
    if (definition.sectionsOnly && (command.body?.length ?? 0) > 0) {
      const first = command.body!.find((child) => !child.disabled) ?? command.body![0]!;
      const sections = allowed.map((name) => `'${name}'`).join(' or ');
      this.report(first, 'outside-section', `Commands of '${command.type}' go in a ${sections} section`);
    }
    if (command.type === 'switch') this.validateCases(command);
    if (command.type === 'retry') {
      const times = command.params.times?.trim();
      if (times && NUMBER_LITERAL.test(times) && (Number(times) < 1 || !Number.isInteger(Number(times)))) {
        this.report(command, 'invalid-value', '--times: expected a whole number of attempts, 1 or more', 'times', 'value');
      }
    }
  }

  /** Two cases with the same value: the second one never runs. */
  private validateCases(command: Command): void {
    const ignoreCase = command.params.ignorecase === 'true';
    const seen = new Set<string>();
    for (const clause of command.branches ?? []) {
      if (clause.type !== 'case' || clause.params.value === undefined) continue;
      const raw = clause.params.value;
      const key = NUMBER_LITERAL.test(raw.trim()) ? `#${Number(raw.trim())}` : ignoreCase ? raw.toLowerCase() : raw;
      if (seen.has(key)) {
        this.report(clause, 'duplicate-case', `Another case above has the value '${raw}': this one never runs`, 'value', 'value', 'warning');
      }
      seen.add(key);
    }
  }

  private validateClauseParams(clause: CommandClause): void {
    if (this.sourceMap?.[clause.id]?.hasSyntaxError) return;
    this.validateParams(clause, CLAUSE_DEFINITIONS[clause.type]);
  }

  /** Checks params of a command or clause against its spec (discriminator, kinds, required). */
  private validateParams(command: Command | CommandClause, definition: ParamSpec): void {
    const { discriminator } = definition;
    let allowed: readonly ParamDefinition[] = definition.params;
    let label = `'${command.type}'`;
    let skipUnknownCheck = false;

    if (discriminator) {
      const value = command.params[discriminator.param];
      const variantNames = Object.keys(discriminator.variants);
      if (value === undefined) {
        if (discriminator.required) {
          this.report(
            command,
            'missing-param',
            `Missing required parameter --${discriminator.param} (one of: ${variantNames.join(', ')})`,
          );
          skipUnknownCheck = true;
        } else {
          allowed = getSpecParams(definition);
        }
      } else if (!discriminator.variants[value]) {
        this.report(
          command,
          'invalid-value',
          `Unknown ${discriminator.param} '${value}' for '${command.type}'.${didYouMean(value, variantNames) || ` Expected one of: ${variantNames.join(', ')}`}`,
          discriminator.param,
        );
        skipUnknownCheck = true;
      } else {
        allowed = getSpecParams(definition, value);
        label = `'${command.type} --${discriminator.param}:${value}'`;
      }
      // The discriminator value itself was checked above; list it only so it is not flagged as unknown.
      allowed = [{ name: discriminator.param, kind: 'string' }, ...allowed];
    }

    const allowExtra = definition.allowsExtraParams === true || skipUnknownCheck;
    this.checkParams(command, command.params, allowed, allowExtra, label);
    this.checkOpenReferences(command);
    this.checkTypedLiteral(command);

    if (definition.requiresOneOf && !definition.requiresOneOf.some((name) => command.params[name] !== undefined)) {
      this.report(
        command,
        'missing-param',
        `Set ${definition.requiresOneOf.map((name) => `--${name}`).join(' or ')}`,
      );
    }
  }

  private checkParams(
    node: Command | CommandClause,
    params: CommandParams,
    allowed: readonly ParamDefinition[],
    allowExtra: boolean,
    label: string,
  ): void {
    const byName = new Map(allowed.map((param) => [param.name, param]));

    for (const [name, value] of Object.entries(params)) {
      const definition = byName.get(name);
      if (!definition) {
        if (!allowExtra) {
          const hint = didYouMean(name, [...byName.keys()]);
          this.report(node, 'unknown-param', `Unknown parameter --${name} for ${label}.${hint}`, name);
        }
        continue;
      }
      const problem = checkValue(definition, value);
      if (problem) this.report(node, 'invalid-value', `--${name}: ${problem}`, name, 'value');
    }

    for (const definition of allowed) {
      if (definition.required && params[definition.name] === undefined) {
        // `param` lets editors show the error on the right field; the span falls back to the keyword.
        this.report(node, 'missing-param', `Missing required parameter --${definition.name}`, definition.name);
      }
    }
  }

  /** `$name` of a known variable without its closing `$` is plain text: most likely a mistake. */
  private checkOpenReferences(node: Command | CommandClause): void {
    if (this.variableNames.size === 0) return;
    const code = codeParamNames(node.type, node.params);
    for (const [name, value] of Object.entries(node.params)) {
      if (code.has(name) || !value.includes('$')) continue;
      const open = findOpenReferences(value).find((reference) => this.variableNames.has(reference.name.toLowerCase()));
      if (open) {
        this.report(
          node,
          'open-reference',
          `--${name}: variables are written between dollar signs; use ${open.text}$ instead of ${open.text}`,
          name,
          'value',
          'warning',
        );
      }
    }
  }

  /** `set --type:number --value:abc`, `input --type:list --default:x`: the literal must fit the type. */
  private checkTypedLiteral(node: Command | CommandClause): void {
    const param = node.type === 'set' ? 'value' : node.type === 'input' ? 'default' : undefined;
    const value = param ? node.params[param] : undefined;
    if (!param || value === undefined) return;
    const problem = checkTypedValue(node.params.type, value);
    if (problem) this.report(node, 'invalid-value', `--${param}: ${problem}`, param, 'value');
  }

  private report(
    node: Command | CommandClause,
    code: string,
    message: string,
    param?: string,
    part: 'name' | 'value' = 'name',
    severity: DslDiagnostic['severity'] = 'error',
  ): void {
    const source = this.sourceMap?.[node.id];
    const paramSource = param ? source?.params[param] : undefined;
    const span: SourceSpan = (part === 'value' ? paramSource?.valueSpan : paramSource?.nameSpan) ??
      source?.keywordSpan ?? { line: node.line ?? 0, column: 1, endColumn: 1 };
    this.diagnostics.push({ severity, code, message, ...span, commandId: node.id, ...(param ? { param } : {}) });
  }
}

/** Returns a description of what is wrong with a param value, or null when it is valid. */
export function checkValue(definition: ParamDefinition, value: string): string | null {
  // Text may legitimately be empty (e.g. --replacement:""); every other kind needs a value.
  if (definition.kind === 'string' || definition.kind === 'value') return null;
  // A single space is a valid key sequence, so only a truly empty value is rejected.
  if (definition.kind === 'keys') return value === '' ? 'value must not be empty' : (parseKeySequence(value).errors[0] ?? null);
  if (value.trim() === '') return 'value must not be empty';

  const isReference = isVariableReference(value);
  switch (definition.kind) {
    case 'number':
      return NUMBER_LITERAL.test(value) || isReference ? null : `expected a number or $variable$, got '${value}'`;
    case 'boolean':
      return value === 'true' || value === 'false' || isReference
        ? null
        : `expected true, false or a $variable$, got '${value}'`;
    case 'enum':
      return definition.values?.includes(value) ? null : `expected one of: ${definition.values?.join(', ')}; got '${value}'`;
    case 'identifier': {
      const bare = /^\$([A-Za-z_][A-Za-z0-9_]*)\$?$/.exec(value)?.[1];
      if (bare) return `use the variable name without '$' (--${definition.name}:${bare})`;
      const reserved = RESERVED_VARIABLE_NAMES.find((name) => name.toLowerCase() === value.toLowerCase());
      if (reserved) return `$${reserved}$ is a built-in variable (${reserved === 'System' ? 'system values' : 'global values'}); choose another name`;
      return IDENTIFIER_PATTERN.test(value) ? null : `'${value}' is not a valid variable name`;
    }
    case 'variable':
      if (IDENTIFIER_PATTERN.test(value)) return `expected a variable reference, did you mean '$${value}$'?`;
      if (isVariableReference(`${value}$`)) return `close the reference with '$': '${value}$'`;
      return isReference ? null : `expected a variable reference like $name$, got '${value}'`;
    case 'expression':
      return null;
  }
  return null;
}

/** Validates a command tree (from the parser or the blocks editor) against the command definitions. */
export function validateCommands(commands: readonly Command[], options: ValidateOptions = {}): DslDiagnostic[] {
  const variableNames = new Set(collectVariables(commands).map((variable) => variable.name.toLowerCase()));
  const openedBrowsers = new Set<string>();
  const collectOpened = (list: readonly Command[]): void => {
    for (const command of list) {
      if (command.type === 'browser' && command.params.action === 'open' && command.params.output) openedBrowsers.add(command.params.output.toLowerCase());
      if (command.body) collectOpened(command.body);
      for (const clause of command.branches ?? []) collectOpened(clause.body);
    }
  };
  collectOpened(commands);
  const validator = new CommandValidator(options.sourceMap, variableNames, openedBrowsers);
  validator.validateList(commands, { loopDepth: 0, catchDepth: 0 }, true);
  return sortDiagnostics(validator.diagnostics);
}

/** Parses and fully validates DSL text. This is what editors should call. */
export function analyzeDsl(source: string, options: ParseOptions = {}): ParseResult {
  const parsed = parseDsl(source, options);
  const semantic = validateCommands(parsed.commands, { sourceMap: parsed.sourceMap });
  return { ...parsed, diagnostics: sortDiagnostics([...parsed.diagnostics, ...semantic]) };
}
