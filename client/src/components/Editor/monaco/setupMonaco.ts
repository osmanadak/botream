import { loader } from '@monaco-editor/react';
import * as monaco from './monacoCore';
import { useGlobalValueNames } from '@/hooks/useGlobalValues';
import { t } from '@/i18n';
// monaco-editor ≥0.55 maps `monaco-editor/*` to `esm/vs/*.js`.
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import {
  acceptsErrorOption,
  BLOCK_END_KEYWORDS,
  CLAUSE_NAMES,
  ERROR_OPTION_PARAMS,
  collectVariables,
  COMMAND_DEFINITIONS,
  COMMAND_NAMES,
  getSpecParams,
  isClauseName,
  specFor,
  parseDsl,
  referenceTo,
  SPECIAL_KEYS,
  SYSTEM_VARIABLE,
  SYSTEM_VARIABLE_FIELDS,
  tokenizeLine,
  variableParts,
  type ClauseName,
  type CommandName,
  type ParamDefinition,
} from '@botream/shared';

export const DSL_LANGUAGE_ID = 'botream-dsl';
export const DSL_THEME = 'botream-light';

type MonarchRule = monaco.languages.IMonarchLanguageRule;

/** Tokens of a formula (after its `=`); shared by the DSL editor and the formula builder. */
export const FORMULA_TOKEN_RULES: MonarchRule[] = [
  [/"/, 'string', '@formulaString'],
  [/\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*\$/, 'variable'],
  [/\$[A-Za-z_]\w*/, 'invalid'],
  [/\d+(?:\.\d+)?/, 'number'],
  [/[A-Za-z_]\w*(?=\s*\()/, 'function'],
  [/\b(?:true|false|null)\b/i, 'constant'],
  [/\b(?:and|or|not)\b/i, 'operator'],
  [/<=|>=|<>|!=|==|[-+*/%&<>=]/, 'operator'],
  [/[(),;]/, 'delimiter'],
  [/\s+/, ''],
  [/./, ''],
];

/** Text in a formula: `""` is a quote, `$references$` are filled in. */
export const FORMULA_STRING_RULES: MonarchRule[] = [
  [/""/, 'string.escape'],
  [/\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*\$/, 'variable'],
  [/[^"$]+/, 'string'],
  [/"/, 'string', '@pop'],
  [/$/, { token: '', next: '@popall' }],
  [/./, 'string'],
];

const BLOCK_KEYWORDS = ['step', 'endstep', 'if', 'elseif', 'else', 'endif', 'loop', 'endloop', 'try', 'catch', 'finally', 'endtry', 'switch', 'case', 'default', 'endswitch', 'retry', 'endretry', 'onerror', 'endonerror', 'break', 'continue'];

let initialized = false;

/** Bundles Monaco locally (no CDN) and registers the Botream DSL language, theme and completions. */
export function setupMonaco(): void {
  if (initialized) return;
  initialized = true;

  self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
  loader.config({ monaco });

  monaco.languages.register({ id: DSL_LANGUAGE_ID });
  monaco.languages.setMonarchTokensProvider(DSL_LANGUAGE_ID, {
    blockKeywords: BLOCK_KEYWORDS,
    tokenizer: {
      root: [
        [/^\s*([a-zA-Z_]\w*)/, { cases: { '$1@blockKeywords': 'keyword.control', '@default': 'keyword' } }],
        // A value starting with = is a formula (=$a$ * 2, ="Order " & $id$): highlighted up to the next --param.
        [/(--[A-Za-z_]\w*:)(=)/, ['attribute.name', { token: 'operator.formula', next: '@formula' }]],
        [/--[A-Za-z_]\w*:/, 'attribute.name'],
        [/"/, 'string', '@string'],
        // Special keys in unquoted values, e.g. --keys:Hello[ENTER] (XPath predicates like [@id] do not match).
        [/\[(?:[A-Za-z]+\+)*[A-Za-z][A-Za-z0-9]*\]/, 'keyword.key'],
        [/\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*\$/, 'variable'],
        [/-?\d+(?:\.\d+)?(?=\s|$)/, 'number'],
        [/\b(?:true|false|null)\b/, 'constant'],
        [/\b(?:and|or)\b/, 'operator'],
      ],
      string: [
        [/`./, 'string.escape'],
        [/\[(?:[A-Za-z]+\+)*[A-Za-z0-9]+\]/, 'keyword.key'],
        [/\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*\$/, 'variable'],
        [/[^"`$[]+/, 'string'],
        [/"/, 'string', '@pop'],
        [/./, 'string'],
      ],
      formula: [[/$/, { token: '', next: '@pop' }], [/\s+(?=--[A-Za-z_]\w*:)/, { token: '', next: '@pop' }], ...FORMULA_TOKEN_RULES],
      formulaString: FORMULA_STRING_RULES,
    },
  } as monaco.languages.IMonarchLanguage);

  monaco.languages.setLanguageConfiguration(DSL_LANGUAGE_ID, {
    brackets: [],
    autoClosingPairs: [{ open: '"', close: '"' }],
    indentationRules: {
      increaseIndentPattern: /^\s*(if|elseif|else|loop|try|catch|finally|switch|case|default|retry|onerror)\b.*$/,
      decreaseIndentPattern: /^\s*(elseif|else|endif|endloop|catch|finally|endtry|case|default|endswitch|endretry|endonerror)\b.*$/,
    },
  });

  monaco.editor.defineTheme(DSL_THEME, {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: '4f46e5', fontStyle: 'bold' },
      { token: 'keyword.control', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'attribute.name', foreground: '0e7490' },
      { token: 'string', foreground: '067647' },
      { token: 'string.escape', foreground: 'c026d3' },
      { token: 'variable', foreground: 'b45309' },
      { token: 'number', foreground: 'b42318' },
      { token: 'constant', foreground: 'b42318' },
      { token: 'operator', foreground: '7c3aed' },
      { token: 'operator.formula', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'function', foreground: '1d4ed8', fontStyle: 'bold' },
      { token: 'invalid', foreground: 'd92d20' },
      { token: 'keyword.key', foreground: 'c2410c', fontStyle: 'bold' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.lineHighlightBackground': '#f7f8fa',
      'editorLineNumber.foreground': '#c0c5ce',
      'editorLineNumber.activeForeground': '#667085',
      'editorIndentGuide.background1': '#eef0f3',
      'editor.selectionBackground': '#dde3e8',
    },
  });

  monaco.languages.registerCompletionItemProvider(DSL_LANGUAGE_ID, {
    triggerCharacters: ['-', ':', '$', '[', '.'],
    provideCompletionItems: (model, position) => {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);

      const typedReference = openReferencePrefix(linePrefix);
      if (typedReference !== null) return { suggestions: variableSuggestions(model, position, typedReference) };
      if (/--keys:"?[^"]*\[[A-Za-z0-9+]*$/.test(linePrefix)) return { suggestions: keySuggestions(position, linePrefix) };
      if (/^\s*[a-zA-Z_]*$/.test(linePrefix)) return { suggestions: keywordSuggestions(range) };

      const line = tokenizeLine(model.getLineContent(position.lineNumber), 1).line;
      const keyword = line?.keyword.toLowerCase();
      if (!keyword || !isParamKeyword(keyword)) return { suggestions: [] };
      const command = keyword;

      const valueMatch = /--([A-Za-z_]\w*):[^\s"]*$/.exec(linePrefix);
      if (valueMatch) return { suggestions: valueSuggestions(command, valueMatch[1]!, line, range) };

      if (/(?:^|\s)-{1,2}[A-Za-z_]*$/.test(linePrefix)) {
        const dashes = /-{1,2}[A-Za-z_]*$/.exec(linePrefix)![0];
        const paramRange = new monaco.Range(position.lineNumber, position.column - dashes.length, position.lineNumber, position.column);
        return { suggestions: paramSuggestions(command, line, paramRange) };
      }
      return { suggestions: [] };
    },
  });

  monaco.languages.registerHoverProvider(DSL_LANGUAGE_ID, {
    provideHover: (model, position) => {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const lineText = model.getLineContent(position.lineNumber);
      const isKeyword = lineText.slice(0, word.startColumn - 1).trim() === '';
      if (isKeyword && (COMMAND_NAMES as readonly string[]).includes(word.word)) {
        const definition = COMMAND_DEFINITIONS[word.word as CommandName];
        return { contents: [{ value: `**${definition.name}** — ${definition.category}` }, { value: definition.description }] };
      }
      const line = tokenizeLine(lineText, 1).line;
      const keyword = line?.keyword.toLowerCase();
      if (keyword && (COMMAND_NAMES as readonly string[]).includes(keyword) && lineText[word.startColumn - 2] === '-') {
        const param = paramsFor(keyword as CommandName, line).find((candidate) => candidate.name === word.word);
        if (param) return { contents: [{ value: describeParam(param) }] };
      }
      return null;
    },
  });
}

type Line = ReturnType<typeof tokenizeLine>['line'];

/** Line keywords whose params we can complete: commands and clauses with params (elseif). */
function isParamKeyword(keyword: string): keyword is CommandName | ClauseName {
  return (COMMAND_NAMES as readonly string[]).includes(keyword) || isClauseName(keyword);
}

function paramsFor(command: CommandName | ClauseName, line: Line): readonly ParamDefinition[] {
  const spec = specFor(command);
  const { discriminator } = spec;
  const value = discriminator ? line?.params.find((param) => param.name === discriminator.param)?.value : undefined;
  // The reserved on-error option (--onerror, --errorto) of every simple command.
  const params = [...getSpecParams(spec, value), ...(!isClauseName(command) && acceptsErrorOption(command) ? ERROR_OPTION_PARAMS : [])];
  return discriminator ? [{ name: discriminator.param, kind: 'enum', required: discriminator.required, values: Object.keys(discriminator.variants) }, ...params] : params;
}

function describeParam(param: ParamDefinition): string {
  const parts = [`**--${param.name}**`, param.required ? '(required)' : '(optional)'];
  if (param.description) parts.push(`— ${param.description}`);
  if (param.values) parts.push(`\n\nValues: ${param.values.join(', ')}`);
  if (param.suggestions) parts.push(`\n\nFor example: ${param.suggestions.map((suggestion) => suggestion.value).join(', ')}`);
  if (param.default !== undefined) parts.push(`\n\nDefault: \`${param.default}\``);
  return parts.join(' ');
}

function keywordSuggestions(range: monaco.IRange): monaco.languages.CompletionItem[] {
  // Commands replaced by others (variable → string, number…) are not suggested; they still read and run.
  const commands = COMMAND_NAMES.filter((name) => !COMMAND_DEFINITIONS[name].supersededBy).map((name, index): monaco.languages.CompletionItem => {
    const definition = COMMAND_DEFINITIONS[name];
    const snippetParts: string[] = [name];
    let tab = 1;
    if (definition.discriminator?.required) {
      snippetParts.push(`--${definition.discriminator.param}:\${${tab++}|${Object.keys(definition.discriminator.variants).join(',')}|}`);
    }
    // Optional discriminators (if, set) snippet their default form, e.g. `if --condition:`.
    const omitted = definition.discriminator && !definition.discriminator.required ? (definition.discriminator.whenOmitted?.params ?? []) : [];
    for (const param of [...definition.params, ...omitted].filter((candidate) => candidate.required)) {
      snippetParts.push(`--${param.name}:\${${tab++}}`);
    }
    let insertText = snippetParts.join(' ');
    if (definition.kind === 'block') {
      const end = BLOCK_END_KEYWORDS[name as keyof typeof BLOCK_END_KEYWORDS];
      const middle = name === 'try' ? '\n\t$0\ncatch\n\t' : name === 'switch' ? `\ncase --value:\${${tab++}}\n\t$0` : '\n\t$0';
      insertText += `${middle}\n${end}`;
    }
    return {
      label: name,
      kind: monaco.languages.CompletionItemKind.Keyword,
      detail: definition.category,
      documentation: definition.description,
      insertText,
      insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
      range,
      sortText: String(index).padStart(3, '0'),
    };
  });
  const clauses = [...CLAUSE_NAMES, ...Object.values(BLOCK_END_KEYWORDS)].map((name) => ({
    label: name,
    kind: monaco.languages.CompletionItemKind.Keyword,
    insertText: name === 'elseif' ? 'elseif --condition:$0' : name === 'case' ? 'case --value:$0' : name,
    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
    range,
    sortText: `zz${name}`,
  }));
  return [...commands, ...clauses];
}

function paramSuggestions(command: CommandName | ClauseName, line: Line, range: monaco.IRange): monaco.languages.CompletionItem[] {
  const used = new Set(line?.params.map((param) => param.name));
  return paramsFor(command, line)
    .filter((param) => !used.has(param.name))
    .map((param, index) => ({
      label: `--${param.name}`,
      kind: monaco.languages.CompletionItemKind.Property,
      detail: param.required ? 'required' : 'optional',
      documentation: { value: describeParam(param) },
      insertText: `--${param.name}:`,
      range,
      sortText: `${param.required ? 0 : 1}${String(index).padStart(3, '0')}`,
      command: { id: 'editor.action.triggerSuggest', title: 'Suggest values' },
    }));
}

function valueSuggestions(command: CommandName | ClauseName, paramName: string, line: Line, range: monaco.IRange): monaco.languages.CompletionItem[] {
  const param = paramsFor(command, line).find((candidate) => candidate.name === paramName);
  if (!param) return [];
  if (param.suggestions) {
    return param.suggestions.map((suggestion, index) => ({
      label: { label: suggestion.value, description: suggestion.description },
      kind: monaco.languages.CompletionItemKind.Property,
      insertText: suggestion.value,
      sortText: String(index).padStart(3, '0'),
      range,
    }));
  }
  const values = param.kind === 'boolean' ? ['true', 'false'] : (param.values ?? []);
  return values.map((value) => ({ label: value, kind: monaco.languages.CompletionItemKind.EnumMember, insertText: value, range }));
}

const CLOSED_REFERENCE = /\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*\$/g;

/**
 * What is typed after an opening `$` right before the cursor (`--value:$ord` → `ord`), or null
 * when the cursor is not inside a reference: a `$` that closes `$name$` does not open another.
 */
function openReferencePrefix(linePrefix: string): string | null {
  const withoutClosed = linePrefix.replace(CLOSED_REFERENCE, (reference) => ' '.repeat(reference.length));
  return /\$([\w.]*)$/.exec(withoutClosed)?.[1] ?? null;
}

/** Variables declared in the document (parsed even when other lines have errors) plus `$System$`; inserts `name$`. */
function variableSuggestions(
  model: monaco.editor.ITextModel,
  position: monaco.Position,
  typed: string,
): monaco.languages.CompletionItem[] {
  const range = new monaco.Range(position.lineNumber, position.column - typed.length, position.lineNumber, position.column);
  // Do not add a second closing `$` when one already follows the cursor.
  const closed = model.getLineContent(position.lineNumber)[position.column - 1] === '$';
  const variables = collectVariables(parseDsl(model.getValue()).commands, { globals: useGlobalValueNames.getState().names });
  const dot = typed.lastIndexOf('.');
  if (dot > 0) {
    // `$row.` → the fields, keys or columns known for row, plus Count / Length.
    const path = typed.slice(0, dot);
    const variable = variables.find((candidate) => candidate.name.toLowerCase() === (/^\w+/.exec(path)?.[0] ?? '').toLowerCase());
    if (!variable) return [];
    const { shape, keys } = variableParts(variable);
    const members = [...new Set([...keys, ...(shape === 'text' ? ['Length'] : shape === 'value' ? [] : ['Count'])])];
    const memberRange = new monaco.Range(position.lineNumber, position.column - (typed.length - dot - 1), position.lineNumber, position.column);
    return members.map((member, index) => ({
      label: { label: member, description: variable.name },
      ...(variable.name === SYSTEM_VARIABLE && !variable.commandId ? { detail: SYSTEM_VARIABLE_FIELDS.find((field) => field.name === member)?.description } : {}),
      kind: monaco.languages.CompletionItemKind.Field,
      insertText: closed ? member : `${member}$`,
      filterText: member,
      sortText: String(index).padStart(4, '0'),
      range: memberRange,
    }));
  }
  return variables.map((variable, index) => ({
    label: { label: referenceTo(variable.name), description: [variable.type, variable.source].filter(Boolean).join(' · ') },
    kind: monaco.languages.CompletionItemKind.Variable,
    insertText: closed ? variable.name : `${variable.name}$`,
    filterText: variable.name,
    sortText: String(index).padStart(4, '0'),
    range,
  }));
}

const KEY_SHORTCUTS = ['CTRL+A', 'CTRL+C', 'CTRL+V', 'CTRL+X', 'CTRL+Z', 'CTRL+S', 'ALT+TAB', 'ALT+F4', 'SHIFT+TAB'];

/** After `[` inside `--keys:`, suggest special keys and common shortcuts; inserts `NAME]`. */
function keySuggestions(position: monaco.Position, linePrefix: string): monaco.languages.CompletionItem[] {
  const typed = /\[([A-Za-z0-9+]*)$/.exec(linePrefix)![1]!;
  const range = new monaco.Range(position.lineNumber, position.column - typed.length, position.lineNumber, position.column);
  return [...SPECIAL_KEYS, ...KEY_SHORTCUTS].map((key, index) => ({
    label: `[${key}]`,
    kind: monaco.languages.CompletionItemKind.Constant,
    insertText: `${key}]`,
    filterText: key,
    sortText: String(index).padStart(3, '0'),
    range,
  }));
}

/** F2 opens the variable list at the cursor (replaces Monaco's default rename, which has no meaning here). */
export function registerVariableHotkey(editor: monaco.editor.IStandaloneCodeEditor): void {
  editor.addAction({
    id: 'botream.insertVariable',
    label: t('Insert variable'),
    keybindings: [monaco.KeyCode.F2],
    run: (target) => {
      const position = target.getPosition();
      const model = target.getModel();
      if (!position || !model) return;
      const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      if (openReferencePrefix(before) === null) target.trigger('keyboard', 'type', { text: '$' });
      target.trigger('keyboard', 'editor.action.triggerSuggest', {});
    },
  });
}
