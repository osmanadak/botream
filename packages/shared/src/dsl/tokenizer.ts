import type { DslDiagnostic, SourceSpan } from './diagnostics.js';

/**
 * DSL lexical rules (one command per line):
 *   keyword --name:value --name:"quoted value"
 *
 * - Quoted values use backtick escapes: `" (quote), `n (newline), `t (tab), `r (CR), `` (backtick).
 *   Backslashes are always literal, so Windows paths and regexes are written as-is.
 * - Unquoted values are taken verbatim up to the next ` --name:` or the end of the line,
 *   so expressions like `--condition:$a>5 and $b<10` need no quotes.
 */

export interface TokenizedParam {
  name: string;
  value: string;
  quoted: boolean;
  nameSpan: SourceSpan;
  valueSpan: SourceSpan;
}

export interface TokenizedLine {
  line: number;
  keyword: string;
  keywordSpan: SourceSpan;
  params: TokenizedParam[];
}

export interface TokenizeResult {
  lines: TokenizedLine[];
  diagnostics: DslDiagnostic[];
}

const ESCAPES: Readonly<Record<string, string>> = { '"': '"', n: '\n', t: '\t', r: '\r', '`': '`' };
const IDENTIFIER_START = /[A-Za-z_]/;
const IDENTIFIER_PART = /[A-Za-z0-9_]/;
/** Where an unquoted value ends: whitespace followed by the next `--name:`. */
const NEXT_PARAM = /\s+--[A-Za-z_][A-Za-z0-9_]*:/g;

const isWhitespace = (char: string | undefined): boolean => char === ' ' || char === '\t';

class LineScanner {
  position = 0;

  constructor(
    readonly text: string,
    readonly lineNumber: number,
  ) {}

  get atEnd(): boolean {
    return this.position >= this.text.length;
  }

  peek(): string | undefined {
    return this.text[this.position];
  }

  skipWhitespace(): void {
    while (isWhitespace(this.peek())) this.position++;
  }

  readIdentifier(): string {
    const start = this.position;
    if (IDENTIFIER_START.test(this.peek() ?? '')) {
      this.position++;
      while (IDENTIFIER_PART.test(this.peek() ?? '')) this.position++;
    }
    return this.text.slice(start, this.position);
  }

  span(start: number, end = this.position): SourceSpan {
    return { line: this.lineNumber, column: start + 1, endColumn: Math.max(end, start + 1) + 1 };
  }

  error(code: string, message: string, start: number, end = this.text.length): DslDiagnostic {
    return { severity: 'error', code, message, ...this.span(start, end) };
  }
}

type ValueResult = { value: string; quoted: boolean; end: number } | { error: DslDiagnostic };

function readQuotedValue(scanner: LineScanner): ValueResult {
  const { text } = scanner;
  const start = scanner.position;
  let index = start + 1;
  let value = '';

  while (index < text.length) {
    const char = text[index]!;
    if (char === '`' && index + 1 < text.length) {
      const escaped = ESCAPES[text[index + 1]!];
      if (escaped !== undefined) {
        value += escaped;
        index += 2;
        continue;
      }
      // Unknown escape: keep the backtick literally.
      value += char;
      index++;
      continue;
    }
    if (char === '"') {
      const end = index + 1;
      if (end < text.length && !isWhitespace(text[end])) {
        return { error: scanner.error('unexpected-after-quote', 'Expected a space after the closing quote', end, end + 1) };
      }
      return { value, quoted: true, end };
    }
    value += char;
    index++;
  }
  return { error: scanner.error('unterminated-string', 'Unterminated string: missing closing quote', start) };
}

function readUnquotedValue(scanner: LineScanner): ValueResult {
  const { text } = scanner;
  const start = scanner.position;
  // `--name:` followed by a space is an empty value.
  if (scanner.atEnd || isWhitespace(scanner.peek())) return { value: '', quoted: false, end: start };
  NEXT_PARAM.lastIndex = start;
  const match = NEXT_PARAM.exec(text);
  const end = match ? match.index : text.length;
  const value = text.slice(start, end).trimEnd();
  return { value, quoted: false, end: start + value.length };
}

/** Tokenizes one line. Returns `null` for blank lines. */
export function tokenizeLine(text: string, lineNumber: number): { line: TokenizedLine | null; diagnostics: DslDiagnostic[] } {
  const scanner = new LineScanner(text, lineNumber);
  scanner.skipWhitespace();
  if (scanner.atEnd) return { line: null, diagnostics: [] };

  const keywordStart = scanner.position;
  const keyword = scanner.readIdentifier();
  if (!keyword || (!scanner.atEnd && !isWhitespace(scanner.peek()))) {
    return {
      line: null,
      diagnostics: [scanner.error('invalid-command', 'Expected a command name at the start of the line', keywordStart)],
    };
  }

  const line: TokenizedLine = { line: lineNumber, keyword, keywordSpan: scanner.span(keywordStart), params: [] };
  const seen = new Set<string>();

  for (;;) {
    scanner.skipWhitespace();
    if (scanner.atEnd) break;

    const paramStart = scanner.position;
    if (!text.startsWith('--', paramStart)) {
      const message =
        line.params.length > 0
          ? 'Unexpected text. Values that start with a space must be quoted, e.g. --name:"value"'
          : 'Expected a parameter in the form --name:value';
      return { line, diagnostics: [scanner.error('expected-param', message, paramStart)] };
    }
    scanner.position += 2;
    const name = scanner.readIdentifier();
    if (!name) {
      return { line, diagnostics: [scanner.error('invalid-param-name', 'Expected a parameter name after --', paramStart)] };
    }
    const nameSpan = scanner.span(paramStart, scanner.position);
    if (scanner.peek() !== ':') {
      return {
        line,
        diagnostics: [scanner.error('expected-colon', `Expected ':' after --${name}`, paramStart, scanner.position + 1)],
      };
    }
    scanner.position++;

    const valueStart = scanner.position;
    const result = scanner.peek() === '"' ? readQuotedValue(scanner) : readUnquotedValue(scanner);
    if ('error' in result) return { line, diagnostics: [result.error] };
    scanner.position = result.end;

    if (seen.has(name)) {
      return {
        line,
        diagnostics: [scanner.error('duplicate-param', `Parameter --${name} is specified more than once`, paramStart, result.end)],
      };
    }
    seen.add(name);
    line.params.push({
      name,
      value: result.value,
      quoted: result.quoted,
      nameSpan,
      valueSpan: scanner.span(valueStart, result.end),
    });
  }

  return { line, diagnostics: [] };
}

export function tokenize(source: string): TokenizeResult {
  const lines: TokenizedLine[] = [];
  const diagnostics: DslDiagnostic[] = [];
  source.split(/\r?\n/).forEach((text, index) => {
    const result = tokenizeLine(text, index + 1);
    if (result.line) lines.push(result.line);
    diagnostics.push(...result.diagnostics);
  });
  return { lines, diagnostics };
}
