import { describe, expect, it } from 'vitest';
import { tokenizeLine } from '@botream/shared';

function tokens(text: string) {
  const { line, diagnostics } = tokenizeLine(text, 1);
  return { keyword: line?.keyword, params: Object.fromEntries(line?.params.map((p) => [p.name, p.value]) ?? []), diagnostics };
}

describe('tokenizeLine', () => {
  it('reads the keyword and params', () => {
    expect(tokens('log --message:hello --level:info')).toEqual({
      keyword: 'log',
      params: { message: 'hello', level: 'info' },
      diagnostics: [],
    });
  });

  it('ignores blank lines and leading indentation', () => {
    expect(tokenizeLine('   ', 1).line).toBeNull();
    expect(tokens('        break').keyword).toBe('break');
  });

  describe('quoted values', () => {
    it('unquotes and keeps spaces', () => {
      expect(tokens('log --message:"Processing started"').params.message).toBe('Processing started');
    });

    it('keeps backslashes literal (Windows paths, regex)', () => {
      expect(tokens('set --path:"C:\\Windows\\notepad.exe"').params.path).toBe('C:\\Windows\\notepad.exe');
      expect(tokens('variable --pattern:"\\d+\\n"').params.pattern).toBe('\\d+\\n');
    });

    it('accepts a trailing backslash before the closing quote', () => {
      expect(tokens('run --arguments:"/c dir C:\\" --output:x').params).toEqual({ arguments: '/c dir C:\\', output: 'x' });
    });

    it('supports backtick escapes', () => {
      expect(tokens('log --message:"say `"hi`"`nnext`tcol ``tick``"').params.message).toBe('say "hi"\nnext\tcol `tick`');
    });

    it('keeps unknown backtick escapes literally', () => {
      expect(tokens('log --message:"a`xb"').params.message).toBe('a`xb');
    });

    it('allows empty quoted values', () => {
      expect(tokens('variable --replacement:""').params.replacement).toBe('');
    });

    it('treats --name:value inside quotes as part of the value', () => {
      expect(tokens('run --arguments:"--input a.csv --output:b" --timeout:5').params).toEqual({
        arguments: '--input a.csv --output:b',
        timeout: '5',
      });
    });
  });

  describe('unquoted values', () => {
    it('run until the next --name: so expressions need no quotes', () => {
      expect(tokens('if --condition:$a$>5 and $b$<10').params.condition).toBe('$a$>5 and $b$<10');
      expect(tokens('loop --type:condition --condition:$x$ != 3 --variable:i').params).toEqual({
        type: 'condition',
        condition: '$x$ != 3',
        variable: 'i',
      });
    });

    it('keep embedded quotes verbatim', () => {
      expect(tokens('if --condition:$status$="active"').params.condition).toBe('$status$="active"');
    });

    it('treat backticks and backslashes literally', () => {
      expect(tokens('set --path:C:\\temp\\`n').params.path).toBe('C:\\temp\\`n');
    });

    it('treat --name: followed by a space as empty', () => {
      expect(tokens('set --value: --name:x').params).toEqual({ value: '', name: 'x' });
    });
  });

  describe('positions', () => {
    it('reports 1-based columns for the keyword, names and values', () => {
      const { line } = tokenizeLine('  log --message:"hi"', 7);
      expect(line?.keywordSpan).toEqual({ line: 7, column: 3, endColumn: 6 });
      expect(line?.params[0]?.nameSpan).toEqual({ line: 7, column: 7, endColumn: 16 });
      expect(line?.params[0]?.valueSpan).toEqual({ line: 7, column: 17, endColumn: 21 });
    });
  });

  describe('errors', () => {
    it.each([
      ['log --message:"oops', 'unterminated-string'],
      ['log --message:"a"b', 'unexpected-after-quote'],
      ['log --message', 'expected-colon'],
      ['log message:x', 'expected-param'],
      ['log --:x', 'invalid-param-name'],
      ['log --level:info --level:debug', 'duplicate-param'],
      ['123 --x:1', 'invalid-command'],
      ['log--x:1', 'invalid-command'],
    ])('%s → %s', (text, code) => {
      const { diagnostics } = tokenizeLine(text, 1);
      expect(diagnostics.map((d) => d.code)).toEqual([code]);
      expect(diagnostics[0]?.severity).toBe('error');
    });

    it('explains that values starting with a space must be quoted', () => {
      const { diagnostics } = tokenizeLine('log --message: hello', 1);
      expect(diagnostics[0]?.message).toMatch(/must be quoted/);
    });
  });
});
