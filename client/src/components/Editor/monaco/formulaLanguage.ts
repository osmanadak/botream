import { FORMULA_FUNCTIONS, referenceTo, type DeclaredVariable } from '@botream/shared';
import { t } from '@/i18n';
import * as monaco from './monacoCore';
import { FORMULA_STRING_RULES, FORMULA_TOKEN_RULES, setupMonaco } from './setupMonaco';

export const FORMULA_LANGUAGE_ID = 'botream-formula';

let registered = false;
/** The variables the open formula builder offers after `$` (set by the builder). */
let offeredVariables: readonly DeclaredVariable[] = [];

export function setFormulaVariables(variables: readonly DeclaredVariable[]): void {
  offeredVariables = variables;
}

/** Registers the formula language (highlighting, function and variable completion) once. */
export function setupFormulaLanguage(): void {
  setupMonaco();
  if (registered) return;
  registered = true;

  monaco.languages.register({ id: FORMULA_LANGUAGE_ID });
  monaco.languages.setMonarchTokensProvider(FORMULA_LANGUAGE_ID, {
    tokenizer: {
      root: [[/^=/, 'operator.formula'], ...FORMULA_TOKEN_RULES],
      formulaString: FORMULA_STRING_RULES,
    },
  } as monaco.languages.IMonarchLanguage);
  monaco.languages.setLanguageConfiguration(FORMULA_LANGUAGE_ID, {
    brackets: [['(', ')']],
    autoClosingPairs: [
      { open: '(', close: ')' },
      { open: '"', close: '"' },
    ],
  });

  monaco.languages.registerCompletionItemProvider(FORMULA_LANGUAGE_ID, {
    triggerCharacters: ['$'],
    provideCompletionItems: (model, position) => {
      const prefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const reference = /\$([A-Za-z_]\w*)?$/.exec(prefix);
      if (reference) {
        const start = position.column - reference[0].length;
        const range = new monaco.Range(position.lineNumber, start, position.lineNumber, position.column);
        return {
          suggestions: offeredVariables.map((variable) => ({
            label: referenceTo(variable.name),
            kind: monaco.languages.CompletionItemKind.Variable,
            detail: variable.type ?? variable.source,
            insertText: referenceTo(variable.name),
            range,
          })),
        };
      }
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      return {
        suggestions: FORMULA_FUNCTIONS.map((definition) => ({
          label: definition.name,
          kind: monaco.languages.CompletionItemKind.Function,
          detail: definition.signature,
          documentation: `${t(definition.description)}\n\n${definition.example}`,
          insertText: definition.maxArgs === 0 ? `${definition.name}()` : `${definition.name}($0)`,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range,
        })),
      };
    },
  });
}
