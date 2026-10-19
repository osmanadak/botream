import type {
  Command,
  CommandClause,
  CommandDefinition,
  CommandParams,
  ParamDefinition,
  ParamSpec,
} from '../types/commands.js';
import { CLAUSE_DEFINITIONS, COMMAND_DEFINITIONS, getSpecParams, isClauseName, isCommandName, LOOP_ONLY_COMMANDS } from './command-definitions.js';
import { conditionSyntaxError } from './conditions.js';
import { didYouMean, sortDiagnostics, type DslDiagnostic, type SourceSpan } from './diagnostics.js';
import { acceptsErrorOption, ERROR_OPTION_PARAMS, ERROR_TO_PARAM, ON_ERROR_PARAM } from './error-handling.js';
import { formulaParamNames, isFormula, validateFormula } from './formulas.js';
import { parseKeySequence } from './keys.js';
import { parseDsl, type ParseOptions, type ParseResult, type SourceMap } from './parser.js';
import { codeParamNames, findOpenReferences, isVariableReference, VARIABLE_REFERENCE_PATTERN } from './references.js';
import { checkTypedValue, NUMBER_LITERAL } from './values.js';
import { collectVariables, RESERVED_VARIABLE_NAMES } from './variables.js';
import { parseExtractColumns } from './web-extract.js';
import { parseJoinKeys, parseTableAggregates } from './data-tables.js';
import { parseExtractFields } from './documents.js';
import { browserUiProblem } from './browser-ui.js';
import { SERVER_MAIL_OWN_SMTP_PARAMS } from './mail-loop.js';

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
  /** The task already has its (enabled) error handler: a second onerror is never used. */
  private seenErrorHandler = false;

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

      if (LOOP_ONLY_COMMANDS.includes(command.type) && scope.loopDepth === 0) {
        this.report(command, 'outside-loop', `'${command.type}' can only be used inside a loop`);
      }
      if (command.type === 'throw' && command.params.message === undefined && scope.catchDepth === 0) {
        this.report(command, 'missing-param', "Set --message (only inside a catch section can 'throw' pass the caught error on without one)", 'message');
      }

      if (command.type === 'onerror') this.validateErrorHandlerPosition(command, isRoot);

      const definition = COMMAND_DEFINITIONS[command.type];
      this.validateParams(command, withErrorOption(definition));
      this.validateErrorOption(command, definition);
      this.validateBrowserReference(command);
      this.validateExtractColumns(command);
      const browserUi = browserUiProblem(command);
      if (browserUi) this.report(command, 'invalid-value', browserUi.message, browserUi.param, browserUi.param === 'window' ? 'name' : 'value');
      this.validateTableOperation(command);
      this.validateExtractFields(command);
      this.validateMailAccount(command);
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

  /** One task error handler, on the main level. */
  private validateErrorHandlerPosition(command: Command, isRoot: boolean): void {
    if (!isRoot) {
      this.report(command, 'onerror-position', 'The task error handler (onerror) goes on the main level of the task, not inside another block');
    } else if (this.seenErrorHandler) {
      this.report(command, 'duplicate-onerror', 'A task has only one error handler (onerror): this one would never run');
    }
    if (isRoot) this.seenErrorHandler = true;
  }

  /**
   * The reserved `--onerror` / `--errorto` option: simple commands only (blocks use try or the
   * task's onerror), and `--errorto` only means something with `--onerror:continue`.
   */
  private validateErrorOption(command: Command, definition: CommandDefinition): void {
    const onError = command.params[ON_ERROR_PARAM];
    const errorTo = command.params[ERROR_TO_PARAM];
    if (onError === undefined && errorTo === undefined) return;
    const param = onError !== undefined ? ON_ERROR_PARAM : ERROR_TO_PARAM;
    if (!acceptsErrorOption(command.type)) {
      this.report(
        command,
        'error-option-not-allowed',
        definition.kind === 'block'
          ? `--${param} is not available on block commands: put the commands in a try block, or handle errors for the whole task with onerror`
          : `'${command.type}' has no on-error option`,
        param,
      );
      return;
    }
    if (errorTo !== undefined && onError?.trim().toLowerCase() !== 'continue') {
      this.report(command, 'errorto-without-continue', '--errorto is only filled when the command continues on error (--onerror:continue)', ERROR_TO_PARAM, 'name', 'warning');
    }
  }

  private validateChildren(command: Command, scope: Scope): void {
    const inner: Scope = {
      loopDepth: scope.loopDepth + (command.type === 'loop' ? 1 : 0),
      // The task error handler holds the error like a catch section: a bare throw passes it on (the run fails).
      catchDepth: scope.catchDepth + (command.type === 'onerror' ? 1 : 0),
    };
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

  /** `capture --action:extract --columns`: a JSON list of named columns (see dsl/web-extract.ts). */
  private validateExtractColumns(command: Command): void {
    if (command.type !== 'capture' || command.params.action !== 'extract' || command.params.columns === undefined) return;
    const { problem } = parseExtractColumns(command.params.columns);
    if (problem) this.report(command, 'invalid-value', `--columns: ${problem}`, 'columns', 'value');
  }

  /** `datatable --action:groupby --aggregates` and `join --on` (see dsl/data-tables.ts); values with $variables$ are checked when the task runs. */
  private validateTableOperation(command: Command): void {
    if (command.type !== 'datatable' && command.type !== 'variable') return;
    const { action, aggregates, on } = command.params;
    if (action === 'groupby' && aggregates !== undefined && !aggregates.includes('$')) {
      const parsed = parseTableAggregates(aggregates);
      if ('error' in parsed) this.report(command, 'invalid-value', `--aggregates: ${parsed.error}`, 'aggregates', 'value');
    }
    if (action === 'join' && on !== undefined && !on.includes('$')) {
      const parsed = parseJoinKeys(on);
      if ('error' in parsed) this.report(command, 'invalid-value', `--on: ${parsed.error}`, 'on', 'value');
    }
  }

  /** `--fields` of `document` and `ai --action:extract` (see dsl/documents.ts); values with $variables$ are checked when the task runs. */
  private validateExtractFields(command: Command): void {
    if (command.type !== 'document' && command.type !== 'ai') return;
    const { action, fields } = command.params;
    if (action !== 'extract' || fields === undefined || fields.includes('$')) return;
    const parsed = parseExtractFields(fields);
    if ('error' in parsed) this.report(command, 'invalid-value', `--fields: ${parsed.error}`, 'fields', 'value');
  }

  /**
   * The mail account of `mail` and `loop --type:mail`: a vault credential (--credential) or a
   * typed-in --username/--password, not both; mailboxes always sign in (sending may use a relay).
   */
  private validateMailAccount(command: Command): void {
    const isLoop = command.type === 'loop' && command.params.type === 'mail';
    if (command.type !== 'mail' && !isLoop) return;
    const { credential, username, password, action, authtype } = command.params;
    if (command.type === 'mail' && action === 'send' && command.params.smtp === undefined) {
      // Through the Botream server's mail settings: the account and the connection are the server's.
      const own = SERVER_MAIL_OWN_SMTP_PARAMS.find((name) => command.params[name] !== undefined);
      if (own) this.report(command, 'invalid-value', `--${own} needs --smtp: without --smtp the message is sent with the mail settings of the Botream server`, own);
      return;
    }
    if (command.type === 'mail' && action === 'send') {
      if (command.params.port === undefined) this.report(command, 'missing-param', '--port is needed with --smtp: 587 (STARTTLS), 465 (TLS) or 25', 'port');
      if (command.params.from === undefined) this.report(command, 'missing-param', '--from is needed with --smtp: the sender address', 'from');
    }
    if (credential !== undefined && username !== undefined) {
      this.report(command, 'invalid-value', 'Use either --credential or --username and --password for the mail account, not both', 'username', 'name');
    } else if (password !== undefined && username === undefined) {
      this.report(command, 'missing-param', '--password needs --username: the user name of the mail account', 'username');
    } else if (credential === undefined && username === undefined && (isLoop || (action !== undefined && action !== 'send'))) {
      this.report(command, 'missing-param', 'Choose the mail account: --vault and --credential (a credential on the Vaults page), or --username and --password', 'credential');
    } else if (action === 'send' && credential === undefined && username === undefined && (authtype === 'password' || authtype === 'oauth2')) {
      this.report(command, 'missing-param', `--authtype:${authtype} needs the mail account: --vault and --credential, or --username and --password`, 'credential');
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
    const formulas = formulaParamNames(node.type, params);

    for (const [name, value] of Object.entries(params)) {
      const definition = byName.get(name);
      // `=…` is a formula: checked as one instead of as a literal of the param's kind.
      if (formulas.has(name) && isFormula(value)) {
        this.checkFormula(node, name, value);
        continue;
      }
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

  /** A formula's syntax error (or references to variables the task does not have), at its position in the value. */
  private checkFormula(node: Command | CommandClause, name: string, value: string): void {
    // datatable --action:addcolumn --value:=$row.Price$ * 2: $row$ is the row being calculated.
    const rowScoped = (node.type === 'datatable' || node.type === 'variable') && node.params.action === 'addcolumn' && name === 'value';
    const variableNames = rowScoped ? new Set([...this.variableNames, 'row']) : this.variableNames;
    for (const problem of validateFormula(value, { variableNames })) {
      const hint = problem.code === 'formula-syntax' ? ` (a value that starts with = is a formula; for text that starts with =, write '= instead)` : '';
      const source = this.sourceMap?.[node.id]?.params[name]?.valueSpan;
      let span: SourceSpan | undefined;
      if (source) {
        const width = source.endColumn - source.column;
        // Exact columns when the value is written as it is (unquoted) or quoted without escapes.
        const offset = width === value.length ? 0 : width === value.length + 2 ? 1 : undefined;
        span =
          offset === undefined
            ? source
            : { line: source.line, column: source.column + offset + problem.start, endColumn: Math.min(source.column + offset + Math.max(problem.end, problem.start + 1), source.endColumn) };
      }
      if (span) this.diagnostics.push({ severity: problem.severity, code: problem.code, message: `--${name}: ${problem.message}${hint}`, ...span, commandId: node.id, param: name });
      else this.report(node, problem.code, `--${name}: ${problem.message}${hint}`, name, 'value', problem.severity);
    }
  }

  /** `$name` of a known variable without its closing `$` is plain text: most likely a mistake. */
  private checkOpenReferences(node: Command | CommandClause): void {
    if (this.variableNames.size === 0) return;
    const code = codeParamNames(node.type, node.params);
    const formulas = formulaParamNames(node.type, node.params);
    for (const [name, value] of Object.entries(node.params)) {
      // Formulas report their own unclosed references.
      if (code.has(name) || !value.includes('$') || (formulas.has(name) && isFormula(value))) continue;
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
    if (isFormula(value) && formulaParamNames(node.type, node.params).has(param)) return;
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

/**
 * The command's spec with the reserved `--onerror` / `--errorto` params added, so they are never
 * reported as unknown (validateErrorOption says where they are not allowed) and their values are checked.
 */
function withErrorOption(definition: CommandDefinition): ParamSpec {
  const own = new Set(definition.params.map((param) => param.name));
  const extra = ERROR_OPTION_PARAMS.filter((param) => !own.has(param.name));
  return extra.length > 0 ? { ...definition, params: [...definition.params, ...extra] } : definition;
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
      return conditionSyntaxError(value);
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
