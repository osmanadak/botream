import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { referenceTo, variableParts, type DeclaredVariable } from '@botream/shared';
import { variableTypeLabel } from '@/components/Variables/values/valueModel';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

type TextElement = HTMLInputElement | HTMLTextAreaElement;

const CLOSED_REFERENCE = /\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*\$/g;

/**
 * What is typed after an opening `$` right before the caret (`Total: $ord` → `ord`), or null
 * when the caret is not inside a reference: a `$` that closes `$name$` does not open another.
 */
export function openReferencePrefix(textBeforeCaret: string): string | null {
  const withoutClosed = textBeforeCaret.replace(CLOSED_REFERENCE, (reference) => ' '.repeat(reference.length));
  return /\$([A-Za-z_][\w]*(?:\.[\w]*|\[\d*\]?)*|)$/.exec(withoutClosed)?.[1] ?? null;
}

interface Suggestion {
  key: string;
  /** Full reference inserted, e.g. `$order.Total$`. */
  reference: string;
  label: string;
  detail?: string;
}

function suggestionsFor(typed: string, variables: readonly DeclaredVariable[]): Suggestion[] {
  const dot = typed.lastIndexOf('.');
  if (dot > 0) {
    // `$row.Na` → fields of row.
    const path = typed.slice(0, dot);
    const partial = typed.slice(dot + 1).toLowerCase();
    const baseName = /^[A-Za-z_]\w*/.exec(path)?.[0] ?? '';
    const variable = variables.find((candidate) => candidate.name.toLowerCase() === baseName.toLowerCase());
    if (!variable) return [];
    const { shape, keys } = variableParts(variable);
    const members = [...keys, ...(shape === 'list' || shape === 'table' || shape === 'keyed' ? ['Count'] : []), ...(shape === 'text' ? ['Length'] : [])];
    return [...new Set(members)]
      .filter((member) => member.toLowerCase().includes(partial))
      .sort((a, b) => Number(!a.toLowerCase().startsWith(partial)) - Number(!b.toLowerCase().startsWith(partial)))
      .map((member) => ({ key: member, reference: `$${path}.${member}$`, label: `.${member}`, detail: variable.name }));
  }
  const needle = typed.toLowerCase();
  return variables
    .filter((variable) => variable.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(needle)) - Number(!b.name.toLowerCase().startsWith(needle)))
    .slice(0, 50)
    .map((variable) => ({
      key: variable.name,
      reference: referenceTo(variable.name),
      label: referenceTo(variable.name),
      detail: [variable.type ? variableTypeLabel(variable.type) : undefined, variable.source].filter(Boolean).join(' · '),
    }));
}

/** Handlers the text control needs; ParamField merges them with its own. */
export interface CompletionHandlers {
  onKeyDown: (event: KeyboardEvent<TextElement>) => boolean;
  onCaret: (event: SyntheticEvent<TextElement>) => void;
  onBlur: () => void;
}

interface VariableCompletionOptions {
  value: string | undefined;
  variables: readonly DeclaredVariable[];
  onChange: (value: string) => void;
  /** Off for fields that take no references (variable names, code). */
  enabled: boolean;
}

/**
 * Suggests the task's variables while a `$name` is being typed in a text field (and their fields
 * after `$name.`); Enter or Tab inserts the full `$name$`, arrows move, Esc closes.
 */
export function useVariableCompletion({ value = '', variables, onChange, enabled }: VariableCompletionOptions): { handlers: CompletionHandlers; popup: ReactNode } {
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const element = useRef<TextElement | null>(null);

  const typed = caret === null || !enabled ? null : openReferencePrefix(value.slice(0, caret));
  const suggestions = useMemo(() => (typed === null ? [] : suggestionsFor(typed, variables)), [typed, variables]);
  const stateKey = `${caret}:${value}`;
  const open = suggestions.length > 0 && dismissed !== stateKey;
  const current = Math.min(active, suggestions.length - 1);

  const insert = (suggestion: Suggestion) => {
    if (caret === null || typed === null) return;
    const start = caret - typed.length - 1;
    // A closing $ already after the caret is replaced, not doubled.
    const end = value[caret] === '$' ? caret + 1 : caret;
    const next = value.slice(0, start) + suggestion.reference + value.slice(end);
    const position = start + suggestion.reference.length;
    onChange(next);
    setCaret(position);
    setDismissed(`${position}:${next}`);
    requestAnimationFrame(() => element.current?.setSelectionRange(position, position));
  };

  const handlers: CompletionHandlers = {
    onKeyDown: (event) => {
      element.current = event.currentTarget;
      if (!open) return false;
      switch (event.key) {
        case 'ArrowDown':
          setActive((current + 1) % suggestions.length);
          break;
        case 'ArrowUp':
          setActive((current - 1 + suggestions.length) % suggestions.length);
          break;
        case 'Enter':
        case 'Tab':
          insert(suggestions[current]!);
          break;
        case 'Escape':
          setDismissed(stateKey);
          break;
        default:
          return false;
      }
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    onCaret: (event) => {
      element.current = event.currentTarget;
      const position = event.currentTarget.selectionStart;
      if (position !== caret) {
        setCaret(position);
        setActive(0);
      }
    },
    onBlur: () => setCaret(null),
  };

  const popup = open && (
        <div
          role="listbox"
          aria-label={t('Variables')}
          className="absolute right-0 left-0 z-[1100] mt-1 max-h-60 overflow-auto rounded-lg py-1"
          style={{ background: palette.surface, boxShadow: '0 12px 28px rgba(16,24,40,0.16)', border: `1px solid ${palette.border}` }}
          // Keeps the focus (and the caret) in the field.
          onMouseDown={(event) => event.preventDefault()}
        >
          {suggestions.map((suggestion, index) => (
            <div
              key={suggestion.key}
              role="option"
              aria-selected={index === current}
              onMouseEnter={() => setActive(index)}
              onClick={() => insert(suggestion)}
              className="flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5"
              style={{ background: index === current ? palette.primarySoft : undefined }}
            >
              <span style={{ fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12, color: '#b45309' }}>{suggestion.label}</span>
              {suggestion.detail && <span style={{ color: palette.textSubtle, fontSize: 11 }}>{suggestion.detail}</span>}
            </div>
          ))}
          <div className="px-3 pt-1 pb-0.5" style={{ color: palette.textSubtle, fontSize: 11, borderTop: `1px solid ${palette.border}` }}>
            {t('Enter or Tab to insert · Esc to close · F2 for list items and keys')}
          </div>
        </div>
  );
  return { handlers, popup };
}
