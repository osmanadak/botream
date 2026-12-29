import { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import { Alert, Button, Empty, Input, Modal, Tag, Tooltip, Typography } from 'antd';
import { CheckCircleFilled, CloseCircleFilled, SearchOutlined } from '@ant-design/icons';
import { FORMULA_FUNCTIONS, validateFormula, type DeclaredVariable, type FormulaCategory, type FormulaFunction } from '@botream/shared';
import { DSL_THEME } from '@/components/Editor/monaco/setupMonaco';
import { FORMULA_LANGUAGE_ID, setFormulaVariables, setupFormulaLanguage } from '@/components/Editor/monaco/formulaLanguage';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { describeResult, knownSample, previewFormula, referencedNames } from './formulaPreview';
import { VariablePickerModal } from './VariablePickerModal';

setupFormulaLanguage();

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace" };

const CATEGORY_LABELS: Record<FormulaCategory, string> = {
  text: t('Text'),
  number: t('Numbers'),
  date: t('Dates'),
  logic: t('Logic'),
  conversion: t('Conversion'),
};

/** Operators offered as buttons: what is inserted, and what it does. */
const OPERATORS: { text: string; insert: string; title: string }[] = [
  { text: '+', insert: ' + ', title: t('Add') },
  { text: '-', insert: ' - ', title: t('Subtract') },
  { text: '*', insert: ' * ', title: t('Multiply') },
  { text: '/', insert: ' / ', title: t('Divide') },
  { text: '&', insert: ' & ', title: t('Join text') },
  { text: '""', insert: '""', title: t('Text (in double quotes)') },
  { text: '=', insert: ' = ', title: t('Equal to') },
  { text: '<>', insert: ' <> ', title: t('Not equal to') },
  { text: '>', insert: ' > ', title: t('Greater than') },
  { text: '<', insert: ' < ', title: t('Less than') },
  { text: 'and', insert: ' and ', title: t('Both are true') },
  { text: 'or', insert: ' or ', title: t('Either is true') },
];

interface FormulaBuilderModalProps {
  open: boolean;
  /** The field's name, for the title. */
  label: string;
  /** The current value; a formula is edited as it is, anything else starts a new one. */
  value: string | undefined;
  variables: readonly DeclaredVariable[];
  onApply: (formula: string) => void;
  onClose: () => void;
}

/** The value a new formula starts with: `=` plus a variable or number that was there already. */
function startingFormula(value: string | undefined): string {
  if (!value) return '=';
  if (value.startsWith('=')) return value;
  if (/^\$[A-Za-z_][\w.[\]]*\$$/.test(value.trim()) || /^-?\d+(\.\d+)?$/.test(value.trim())) return `=${value.trim()}`;
  return `="${value.replace(/"/g, '""')}"`;
}

type LoneOperand = 'text' | 'variable' | 'number';

/** What the whole formula is when it is a single value (`="Status"`, `=$name$`, `=12`), else null. */
function loneOperand(formula: string): { kind: LoneOperand; text: string } | null {
  if (!formula.startsWith('=')) return null;
  const body = formula.slice(1).trim();
  if (/^"(?:[^"]|"")*"$/.test(body)) return { kind: 'text', text: body };
  if (/^\$[A-Za-z_][\w.[\]]*\$$/.test(body)) return { kind: 'variable', text: body };
  if (/^-?\d+(\.\d+)?$/.test(body)) return { kind: 'number', text: body };
  return null;
}

/**
 * Whether a function can take a lone value as its first argument: a variable fits any function
 * with arguments; text fits functions whose first argument is text or any value (upper, len,
 * value…); a number fits those taking a number or any value (round, abs, totext…).
 */
function wrapsOperand(definition: FormulaFunction, kind: LoneOperand): boolean {
  if (definition.maxArgs === 0) return false;
  if (kind === 'variable') return true;
  const first = /\(\s*([a-z]+)/.exec(definition.signature)?.[1] ?? '';
  return kind === 'text' ? first === 'text' || first === 'value' : first === 'number' || first === 'value';
}

/**
 * The formula builder: an editor with highlighting and error marks, the functions (searchable,
 * click to insert), the variables, and a live preview calculated in the browser with sample values.
 */
export function FormulaBuilderModal({ open, label, value, variables, onApply, onClose }: FormulaBuilderModalProps) {
  const [formula, setFormula] = useState(() => startingFormula(value));
  const [search, setSearch] = useState('');
  const [samples, setSamples] = useState<Map<string, string>>(new Map());
  const [pickerOpen, setPickerOpen] = useState(false);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormula(startingFormula(value));
    setSearch('');
    setSamples(new Map());
    setFormulaVariables(variables);
    // Only when the dialog opens: the value is edited here until Apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The field held a plain value (text, a variable or a number), not a formula yet.
  const startedFromValue = !!value && !value.startsWith('=');
  const variableNames = useMemo(() => new Set(variables.map((variable) => variable.name.toLowerCase())), [variables]);
  const problems = useMemo(() => (formula.startsWith('=') ? validateFormula(formula, { variableNames }) : []), [formula, variableNames]);
  const error = problems.find((problem) => problem.severity === 'error');
  const preview = useMemo(() => (error ? null : previewFormula(formula, variables, samples)), [error, formula, variables, samples]);
  const referenced = useMemo(() => referencedNames(formula), [formula]);
  // Enter in the editor applies a formula without syntax errors (the editor keeps its first handler).
  const applyRef = useRef<(text: string) => void>(() => undefined);
  applyRef.current = (text: string) => {
    if (!error && text.trim() !== '=' && text.trim() !== '') onApply(text);
  };

  // Error underline in the editor.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;
    monaco.editor.setModelMarkers(
      model,
      'formula',
      problems.map((problem) => {
        const start = model.getPositionAt(problem.start);
        const end = model.getPositionAt(Math.max(problem.end, problem.start + 1));
        return {
          severity: problem.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
          message: problem.message,
          startLineNumber: start.lineNumber,
          startColumn: start.column,
          endLineNumber: end.lineNumber,
          endColumn: end.column,
        };
      }),
    );
  }, [problems]);

  /** Inserts text at the cursor; `back` moves the cursor that many characters back (inside parentheses). */
  const insert = (text: string, back = 0) => {
    const editor = editorRef.current;
    if (!editor) {
      setFormula((current) => current + text);
      return;
    }
    const model = editor.getModel();
    let selection = editor.getSelection();
    if (!model || !selection) return;
    // Nothing goes before the leading =.
    if (selection.startLineNumber === 1 && selection.startColumn === 1 && model.getValue().startsWith('=')) {
      selection = selection.setStartPosition(1, 2).setEndPosition(Math.max(selection.endLineNumber, 1), Math.max(selection.endColumn, 2));
    }
    // An operator (" & ", " + "…) goes after a selected starting value instead of replacing it.
    if (text.startsWith(' ') && !selection.isEmpty() && loneOperand(model.getValue()) && model.getValueInRange(selection).trim() === model.getValue().slice(1).trim()) {
      selection = selection.setStartPosition(selection.endLineNumber, selection.endColumn);
    }
    editor.executeEdits('formula-builder', [{ range: selection, text, forceMoveMarkers: true }]);
    const position = editor.getPosition();
    if (position && back > 0) editor.setPosition({ lineNumber: position.lineNumber, column: position.column - back });
    editor.focus();
  };

  /**
   * Inserts a function at the cursor. When the whole formula is a single value (the field's text
   * `="Status"`, a variable or a number), the function takes it as its first argument if it fits
   * (`=upper("Status")`, `=round($total$)`) or replaces it otherwise (`=today()`), so a click
   * never leaves `="Status"today()`. Undo (Ctrl+Z) restores the value.
   */
  const insertFunction = (definition: FormulaFunction) => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    const operand = loneOperand(model?.getValue() ?? formula);
    if (!editor || !model || !operand) {
      insert(`${definition.name}()`, definition.maxArgs === 0 ? 0 : 1);
      return;
    }
    const wrap = wrapsOperand(definition, operand.kind);
    const text = `=${definition.name}(${wrap ? operand.text : ''})`;
    editor.executeEdits('formula-builder', [{ range: model.getFullModelRange(), text, forceMoveMarkers: true }]);
    // Inside the parentheses, after the value, to add more arguments; after them when nothing more fits.
    const atEnd = definition.maxArgs === 0 || (wrap && definition.maxArgs === 1);
    editor.setPosition(model.getPositionAt(atEnd ? text.length : text.length - 1));
    editor.focus();
  };

  const matches = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return FORMULA_FUNCTIONS.filter(
      (definition) => !needle || definition.name.includes(needle) || t(definition.description).toLowerCase().includes(needle) || definition.description.toLowerCase().includes(needle),
    );
  }, [search]);

  const byCategory = useMemo(() => {
    const groups = new Map<FormulaCategory, FormulaFunction[]>();
    for (const definition of matches) groups.set(definition.category, [...(groups.get(definition.category) ?? []), definition]);
    return [...groups.entries()];
  }, [matches]);

  const byName = useMemo(() => new Map(variables.map((variable) => [variable.name.toLowerCase(), variable])), [variables]);
  const result = preview?.result;
  const described = result?.ok ? describeResult(result.value) : null;

  return (
    <Modal
      open={open}
      title={t('Formula for {field}', { field: label })}
      width="min(980px, 94vw)"
      onCancel={onClose}
      destroyOnHidden
      footer={
        <div className="flex items-center justify-between gap-2">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('Text in double quotes, & joins text, numbers with a dot (1.5).')}
          </Typography.Text>
          <div className="flex gap-2">
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button type="primary" disabled={formula.trim() === '=' || formula.trim() === ''} onClick={() => onApply(formula)}>
              {t('Apply')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Typography.Text type="secondary">
          {t('A value that starts with = is calculated when the command runs, like a formula in Excel.')}
        </Typography.Text>
        <div className="overflow-hidden rounded-md" style={{ border: `1px solid ${error ? palette.danger : palette.border}` }}>
          <Editor
            language={FORMULA_LANGUAGE_ID}
            theme={DSL_THEME}
            height={92}
            value={formula}
            onMount={(editor, monaco) => {
              editorRef.current = editor;
              monacoRef.current = monaco;
              const model = editor.getModel();
              if (model) {
                // The field's own text (not a formula yet) starts selected: typing replaces it,
                // a function takes it as its first value (see insertFunction).
                if (startedFromValue && loneOperand(model.getValue())) {
                  const end = model.getPositionAt(model.getValueLength());
                  editor.setSelection(new monaco.Selection(1, 2, end.lineNumber, end.column));
                } else editor.setPosition(model.getPositionAt(model.getValueLength()));
              }
              editor.focus();
              // Enter applies the formula instead of starting a new line.
              editor.addCommand(monaco.KeyCode.Enter, () => applyRef.current(editor.getValue()), '!suggestWidgetVisible');
            }}
            onChange={(next) => setFormula((next ?? '').replace(/\r?\n/g, ' '))}
            options={{
              ...MONOSPACE,
              fontSize: 14,
              lineNumbers: 'off',
              glyphMargin: false,
              folding: false,
              lineDecorationsWidth: 8,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              renderLineHighlight: 'none',
              overviewRulerLanes: 0,
              overviewRulerBorder: false,
              hideCursorInOverviewRuler: true,
              automaticLayout: true,
              fixedOverflowWidgets: true,
              quickSuggestions: { other: true, strings: false, comments: false },
              padding: { top: 8, bottom: 8 },
              scrollbar: { vertical: 'auto', horizontal: 'hidden' },
            }}
          />
        </div>
        {problems.length > 0 ? (
          <div className="flex flex-col gap-1">
            {problems.map((problem) => (
              <Typography.Text key={`${problem.start}-${problem.message}`} type={problem.severity === 'error' ? 'danger' : 'warning'} style={{ fontSize: 13 }}>
                {problem.severity === 'error' ? <CloseCircleFilled /> : null} {problem.message}
              </Typography.Text>
            ))}
          </div>
        ) : startedFromValue && formula === startingFormula(value) && loneOperand(formula) ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t("The field's current value is selected: type to replace it, or click a function to use it as the function's first value.")}
          </Typography.Text>
        ) : null}

        <div className="flex flex-wrap items-center gap-1">
          {OPERATORS.map((operator) => (
            <Tooltip key={operator.text} title={operator.title}>
              <Button size="small" style={MONOSPACE} onClick={() => insert(operator.insert, operator.insert === '""' ? 1 : 0)}>
                {operator.text}
              </Button>
            </Tooltip>
          ))}
          <Button size="small" type="dashed" onClick={() => setPickerOpen(true)}>
            {t('Insert variable')}
          </Button>
        </div>

        <div className="grid gap-3" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)' }}>
          <div className="flex min-w-0 flex-col gap-2">
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder={t('Search functions (e.g. round, date, upper)')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="overflow-y-auto rounded-md" style={{ maxHeight: 320, border: `1px solid ${palette.border}` }}>
              {byCategory.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No function matches')} />
              ) : (
                byCategory.map(([category, definitions]) => (
                  <div key={category}>
                    <div className="px-3 py-1" style={{ fontSize: 12, fontWeight: 600, color: palette.textSubtle, background: palette.pageBg }}>
                      {CATEGORY_LABELS[category]}
                    </div>
                    {definitions.map((definition) => (
                      <button
                        key={definition.name}
                        type="button"
                        className="block w-full cursor-pointer border-0 bg-transparent px-3 py-1.5 text-left hover:bg-gray-100"
                        title={t('Click to insert')}
                        onClick={() => insertFunction(definition)}
                      >
                        <div style={{ ...MONOSPACE, fontSize: 13, fontWeight: 600 }}>{definition.signature}</div>
                        <div style={{ fontSize: 12 }}>{t(definition.description)}</div>
                        <div style={{ ...MONOSPACE, fontSize: 12, color: palette.textSubtle }}>{definition.example}</div>
                      </button>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <Typography.Text strong>{t('Result preview')}</Typography.Text>
            {error ? (
              <Alert type="error" showIcon message={t('Fix the formula to see its result')} />
            ) : preview && preview.missing.length > 0 ? (
              <Alert type="info" showIcon message={t('Type sample values for the variables below to see the result')} />
            ) : result?.ok && described ? (
              <div className="rounded-md px-3 py-2" style={{ border: `1px solid ${palette.border}` }}>
                <div className="flex items-center gap-2">
                  <CheckCircleFilled style={{ color: palette.success }} />
                  <Tag>{described.kind}</Tag>
                </div>
                <div className="mt-1 break-all" style={{ ...MONOSPACE, fontSize: 15, whiteSpace: 'pre-wrap' }}>
                  {described.text}
                </div>
              </div>
            ) : result && !result.ok ? (
              <Alert type="warning" showIcon message={t('With these sample values the formula fails when it runs')} description={result.error} />
            ) : null}
            {referenced.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('Sample values (only for the preview; the task uses the real values)')}
                </Typography.Text>
                {referenced.map((name) => {
                  const variable = byName.get(name.toLowerCase());
                  const known = knownSample(variable);
                  return (
                    <div key={name} className="flex items-center gap-2">
                      <span className="shrink-0" style={{ ...MONOSPACE, fontSize: 12, color: '#b45309', minWidth: 90 }}>
                        ${name}$
                      </span>
                      <Input
                        size="small"
                        value={samples.get(name.toLowerCase()) ?? ''}
                        placeholder={known ? t('Initial value: {value}', { value: variable?.initialValue ?? '…' }) : t('Type a sample value')}
                        onChange={(event) => setSamples((current) => new Map(current).set(name.toLowerCase(), event.target.value))}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
      <VariablePickerModal open={pickerOpen} variables={variables} onPick={(reference) => insert(reference)} onClose={() => setPickerOpen(false)} />
    </Modal>
  );
}
