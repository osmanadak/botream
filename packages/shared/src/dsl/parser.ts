import type { Command, CommandClause, CommandParams } from '../types/commands.js';
import {
  BLOCK_END_KEYWORDS,
  CLAUSE_DEFINITIONS,
  CLAUSE_NAMES,
  COMMAND_DEFINITIONS,
  COMMAND_NAMES,
  DISABLED_PARAM,
  isClauseName,
  isCommandName,
} from './command-definitions.js';
import { didYouMean, sortDiagnostics, type DslDiagnostic, type SourceSpan } from './diagnostics.js';
import { upgradeLegacyActions } from './legacy.js';
import { tokenize, type TokenizedLine } from './tokenizer.js';

export interface ParamSource {
  nameSpan: SourceSpan;
  valueSpan: SourceSpan;
}

export interface NodeSource {
  keywordSpan: SourceSpan;
  params: Record<string, ParamSource>;
  /** The line also produced a syntax error; semantic checks for it are suppressed. */
  hasSyntaxError: boolean;
}

/** Maps command/clause ids to where they came from in the text (for editor markers). */
export type SourceMap = Record<string, NodeSource>;

export interface ParseOptions {
  /** Id generator for new nodes. Defaults to random UUIDs. */
  createId?: () => string;
}

export interface ParseResult {
  commands: Command[];
  /** Syntax and block-structure diagnostics (see `analyzeDsl` for full validation). */
  diagnostics: DslDiagnostic[];
  sourceMap: SourceMap;
}

type BlockType = keyof typeof BLOCK_END_KEYWORDS;

interface OpenBlock {
  command: Command & { type: BlockType; body: Command[] };
  clause: CommandClause | null;
}

const END_KEYWORDS = new Map<string, BlockType>(
  Object.entries(BLOCK_END_KEYWORDS).map(([block, end]) => [end, block as BlockType]),
);
const ALL_KEYWORDS: readonly string[] = [...COMMAND_NAMES, ...CLAUSE_NAMES, ...END_KEYWORDS.keys()];

let fallbackCounter = 0;
function defaultCreateId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return cryptoApi?.randomUUID?.() ?? `cmd-${Date.now().toString(36)}-${(fallbackCounter++).toString(36)}`;
}

function toParams(line: TokenizedLine): CommandParams {
  return Object.fromEntries(line.params.map((param) => [param.name, param.value]));
}

function toSource(line: TokenizedLine, syntaxErrorLines: ReadonlySet<number>): NodeSource {
  return {
    keywordSpan: line.keywordSpan,
    params: Object.fromEntries(line.params.map((param) => [param.name, { nameSpan: param.nameSpan, valueSpan: param.valueSpan }])),
    hasSyntaxError: syntaxErrorLines.has(line.line),
  };
}

/** Parses DSL text into the JSON command tree. Never throws; problems are reported as diagnostics. */
export function parseDsl(source: string, options: ParseOptions = {}): ParseResult {
  const createId = options.createId ?? defaultCreateId;
  const { lines, diagnostics } = tokenize(source);
  const syntaxErrorLines = new Set(diagnostics.map((diagnostic) => diagnostic.line));
  const sourceMap: SourceMap = {};
  const root: Command[] = [];
  const stack: OpenBlock[] = [];

  const error = (code: string, message: string, span: SourceSpan): void => {
    diagnostics.push({ severity: 'error', code, message, ...span });
  };

  const currentBody = (): Command[] => {
    const top = stack.at(-1);
    if (!top) return root;
    return top.clause ? top.clause.body : top.command.body;
  };

  for (const line of lines) {
    const keyword = line.keyword.toLowerCase();

    if (isCommandName(keyword)) {
      const definition = COMMAND_DEFINITIONS[keyword];
      const params = toParams(line);
      // --disabled is not a command param: it switches the command off (see Command.disabled).
      const disabled = params[DISABLED_PARAM]?.toLowerCase() === 'true';
      delete params[DISABLED_PARAM];
      const command: Command = { id: createId(), type: keyword, params, line: line.line, ...(disabled ? { disabled } : {}) };
      sourceMap[command.id] = toSource(line, syntaxErrorLines);
      currentBody().push(command);

      if (definition.kind === 'block') {
        command.body = [];
        if (definition.clauses) command.branches = [];
        stack.push({ command: command as OpenBlock['command'], clause: null });
      }
      continue;
    }

    if (isClauseName(keyword)) {
      const clauseDefinition = CLAUSE_DEFINITIONS[keyword];
      const top = stack.at(-1);
      if (!top || top.command.type !== clauseDefinition.parent) {
        error('unexpected-clause', `'${keyword}' without a matching '${clauseDefinition.parent}'`, line.keywordSpan);
        continue;
      }
      const clause: CommandClause = { id: createId(), type: keyword, params: toParams(line), line: line.line, body: [] };
      sourceMap[clause.id] = toSource(line, syntaxErrorLines);
      top.command.branches ??= [];
      top.command.branches.push(clause);
      top.clause = clause;
      continue;
    }

    const closes = END_KEYWORDS.get(keyword);
    if (closes) {
      const top = stack.at(-1);
      if (line.params.length > 0) {
        error('unexpected-params', `'${keyword}' does not take parameters`, line.params[0]!.nameSpan);
      }
      if (!top) {
        error('unexpected-end', `'${keyword}' without a matching '${closes}'`, line.keywordSpan);
      } else if (top.command.type !== closes) {
        const expected = BLOCK_END_KEYWORDS[top.command.type];
        error(
          'mismatched-end',
          `Expected '${expected}' to close '${top.command.type}' on line ${top.command.line} but found '${keyword}'`,
          line.keywordSpan,
        );
      } else {
        stack.pop();
      }
      continue;
    }

    error('unknown-command', `Unknown command '${line.keyword}'.${didYouMean(keyword, ALL_KEYWORDS)}`, line.keywordSpan);
  }

  for (const open of stack) {
    const span = sourceMap[open.command.id]?.keywordSpan;
    if (span) {
      error(
        'unclosed-block',
        `'${open.command.type}' block is not closed (missing '${BLOCK_END_KEYWORDS[open.command.type]}')`,
        span,
      );
    }
  }

  // Old spellings (capture --action:type) are read as their current form; the text is a view of the JSON.
  return { commands: upgradeLegacyActions(root), diagnostics: sortDiagnostics(diagnostics), sourceMap };
}
