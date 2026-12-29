import { describe, expect, it } from 'vitest';
import {
  acceptsFormula,
  COMMAND_DEFINITIONS,
  evaluateFormula,
  formulaFunction,
  formulaNeedingNewAgent,
  formulaParamNames,
  FORMULA_FUNCTIONS,
  formulaTokens,
  formulaValueToText,
  parseFormula,
  serializeDsl,
  upgradeStoredCommands,
  validateCommands,
  validateFormula,
  wallClockDate,
  withCanonicalLineNumbers,
  withFormulas,
  type Command,
  type FormulaValue,
} from '@botream/shared';
import { analyze, parse, readFixture, shape } from './helpers.js';

interface FormulaCase {
  formula: string;
  variables?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  invalid?: string;
}

const CASES = (JSON.parse(readFixture('formula-cases.json')) as { cases: FormulaCase[] }).cases;

/** JSON values of the cases as formula values: {"date": "..."} is a date. */
function toValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toValue);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.date === 'string' && Object.keys(record).length === 1) {
      const [, y, m, d, h, mi, s] = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(record.date)!.map(Number);
      return wallClockDate(y!, m!, d!, h!, mi!, s!);
    }
    return Object.fromEntries(Object.entries(record).map(([key, inner]) => [key, toValue(inner)]));
  }
  return value;
}

function evaluate(formula: string, variables: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(variables).map(([name, value]) => [name.toLowerCase(), toValue(value)]));
  return evaluateFormula(formula, { variable: (name) => (values.has(name.toLowerCase()) ? { value: values.get(name.toLowerCase()) } : undefined) });
}

function expected(value: unknown): FormulaValue {
  return toValue(value) as FormulaValue;
}

describe('formula cases (shared with the agent tests)', () => {
  it.each(CASES.map((testCase) => [testCase.formula, testCase] as const))('%s', (_formula, testCase) => {
    const parsed = parseFormula(testCase.formula);
    if (testCase.invalid !== undefined) {
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.problem.message).toContain(testCase.invalid);
      return;
    }
    expect(parsed.ok, parsed.ok ? '' : parsed.problem.message).toBe(true);
    const result = evaluate(testCase.formula, testCase.variables);
    if (testCase.error !== undefined) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain(testCase.error);
      return;
    }
    expect(result.ok, result.ok ? '' : result.error).toBe(true);
    if (!result.ok) return;
    const want = expected(testCase.result);
    if (want instanceof Date) expect(formulaValueToText(result.value)).toBe(formulaValueToText(want));
    else expect(result.value).toEqual(want);
  });
});

describe('formula parser', () => {
  it('reports the position of a syntax error', () => {
    const parsed = parseFormula('=round(1, 2, 3)');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.problem).toMatchObject({ start: 1, code: 'formula-arguments' });
    const unknown = parseFormula('=1 + foo(2)');
    if (!unknown.ok) expect(unknown.problem).toMatchObject({ start: 5, end: 8, code: 'formula-unknown-function' });
  });

  it('reports the position of a calculation error', () => {
    const result = evaluate('=$a$ / 0', { a: 1 });
    expect(result).toMatchObject({ ok: false, error: 'division by zero', start: 5, end: 6 });
  });

  it('tokenizes for highlighting without failing', () => {
    expect(formulaTokens('=round($a$, 2) & "x"').map((token) => token.kind)).toEqual(['name', 'paren', 'reference', 'separator', 'number', 'paren', 'operator', 'text']);
    expect(formulaTokens('="open').map((token) => token.kind)).toEqual(['error']);
    expect(formulaTokens('plain')).toEqual([]);
  });

  it('documents every function with an example that parses', () => {
    for (const definition of FORMULA_FUNCTIONS) {
      expect(definition.description.length).toBeGreaterThan(5);
      expect(parseFormula(definition.example).ok, definition.example).toBe(true);
      expect(formulaFunction(definition.name.toUpperCase())).toBe(definition);
    }
  });

  it('warns about variables the task does not have', () => {
    expect(validateFormula('=$a$ + $b$', { variableNames: new Set(['a']) })).toEqual([
      { message: 'the task has no variable named b', start: 7, end: 10, severity: 'warning', code: 'formula-unknown-variable' },
    ]);
  });
});

describe('where formulas apply', () => {
  it('accepts values, text, numbers and true/false but not names, choices, code or literal params', () => {
    const set = COMMAND_DEFINITIONS.set.discriminator!.variants.number!.params.find((param) => param.name === 'value')!;
    expect(acceptsFormula(set)).toBe(true);
    expect(acceptsFormula({ name: 'output', kind: 'identifier' })).toBe(false);
    expect(acceptsFormula({ name: 'action', kind: 'enum', values: ['a'] })).toBe(false);
    expect(acceptsFormula({ name: 'code', kind: 'string', language: 'javascript' })).toBe(false);
    expect(acceptsFormula({ name: 'condition', kind: 'expression' })).toBe(false);
    expect([...formulaParamNames('excel', { action: 'writeformula' })]).not.toContain('formula');
    expect([...formulaParamNames('comment', { text: '=x' })]).toEqual([]);
    expect([...formulaParamNames('log', { message: '=1' })]).toContain('message');
    // runtask: input values yes, output mappings no.
    expect([...formulaParamNames('runtask', { name: 'Sub', amount: '=1', totalTo: 'x' })]).toEqual(expect.arrayContaining(['amount']));
    expect([...formulaParamNames('runtask', { name: 'Sub', amount: '=1', totalTo: 'x' })]).not.toContain('totalTo');
  });
});

describe('validation of commands with formulas', () => {
  it('accepts formulas in number and true/false params and in typed set values', () => {
    expect(analyze('set --name:a --type:number --value:5\nset --name:b --type:number --value:=$a$ * 2\nlog --message:="Total: " & $b$\nloop --type:range --from:1 --to:=$a$ + 1 --variable:i\nendloop')).toEqual([]);
    expect(analyze('set --name:ok --type:boolean --value:=1 > 0\nif --type:boolean --value:=not($ok$)\nendif')).toEqual([]);
  });

  it('reports formula errors on the value, at their column', () => {
    const [diagnostic] = analyze('log --message:=upper("a", 2)');
    expect(diagnostic).toMatchObject({ code: 'formula-arguments', param: 'message', line: 1, column: 16, severity: 'error' });
    expect(diagnostic!.message).toContain('upper() takes 1 value, got 2');
  });

  it('suggests the apostrophe for text that starts with =', () => {
    const [diagnostic] = analyze('log --message:"=== done ==="');
    expect(diagnostic!.message).toContain("write '= instead");
    expect(analyze("log --message:\"'=== done ===\"")).toEqual([]);
  });

  it('keeps literal params (Excel formulas, comments) as text', () => {
    expect(analyze('comment --text:"=== Section ==="')).toEqual([]);
    expect(analyze('excel --action:open --file:C:\\a.xlsx --session:x\nexcel --action:writeformula --session:x --col:A --row:1 --formula:=SUM(B1:B3)')).toEqual([]);
  });

  it('warns about unknown variables in a formula but not about built-ins', () => {
    const diagnostics = validateCommands(parse('log --message:=$nothing$ & $System.Year$'));
    expect(diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([['formula-unknown-variable', 'warning']]);
  });
});

describe('serialization', () => {
  it('writes formulas unquoted so their own quotes need no escaping', () => {
    const commands: Command[] = [{ id: 'a', type: 'log', params: { message: '="Order " & $id$ & " is ready"', level: 'info' } }];
    const text = serializeDsl(commands);
    expect(text).toBe('log --message:="Order " & $id$ & " is ready" --level:info');
    expect(shape(parse(text))).toEqual(shape(commands));
  });
});

describe('older tasks and agents', () => {
  it('escapes a leading = of tasks saved before formulas', () => {
    const older: Command[] = [
      { id: 'a', type: 'log', params: { message: '=== done ===' } },
      { id: 'b', type: 'comment', params: { text: '=== Section ===' } },
      { id: 'c', type: 'excel', params: { action: 'writeformula', session: 'x', col: 'A', row: '1', formula: '=SUM(B1:B2)' } },
      { id: 'd', type: 'log', params: { message: "'=quoted" } },
    ];
    const upgraded = upgradeStoredCommands(older, 4);
    expect(upgraded.map((command) => command.params)).toEqual([
      { message: "'=== done ===" },
      { text: '=== Section ===' },
      { action: 'writeformula', session: 'x', col: 'A', row: '1', formula: '=SUM(B1:B2)' },
      { message: "''=quoted" },
    ]);
    expect(upgradeStoredCommands(older, 5)[0]!.params.message).toBe('=== done ===');
    // What the agent gets: the same text as before formulas.
    expect(withFormulas(upgraded).map((command) => [command.params.message ?? command.params.text ?? command.params.formula, command.formulas])).toEqual([
      ['=== done ===', undefined],
      ['=== Section ===', undefined],
      ['=SUM(B1:B2)', undefined],
      ["'=quoted", undefined],
    ]);
  });

  it('lists the formula params of every node for the agent', () => {
    const sent = withFormulas(parse('if --type:number --left:=$a$ + 1 --operator:> --right:5\n    log --message:="x" & $a$ --level:info\nelseif --type:string --left:=lower($s$) --operator:equals --right:a\nendif'));
    expect(sent[0]!.formulas).toEqual(['left']);
    expect(sent[0]!.body![0]!.formulas).toEqual(['message']);
    expect(sent[0]!.branches![0]!.formulas).toEqual(['left']);
  });

  it('names the first formula for agents without the formulas capability', () => {
    const commands = withCanonicalLineNumbers(parse('log --message:plain\nloop --type:range --from:1 --to:3 --variable:i\n    log --message:=1 + 1\nendloop'));
    expect(formulaNeedingNewAgent(commands)).toBe('a formula in --message on line 3');
    expect(formulaNeedingNewAgent(parse("log --message:\"'=== text ===\""))).toBeNull();
    expect(formulaNeedingNewAgent(parse('log --message:=1 --disabled:true'))).toBeNull();
  });
});
