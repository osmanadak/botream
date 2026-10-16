import { useEffect, useMemo, useRef, useState } from 'react';
import { App, Input, Modal, type InputRef } from 'antd';
import { EnterOutlined, SearchOutlined } from '@ant-design/icons';
import { create } from 'zustand';
import { getLocale, t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { ClauseIconTile, CommandIconTile, iconForParams } from './commandVisuals';
import { editorActions } from './editorActions';
import { quickAddEntries, searchQuickAdd, type QuickAddEntry } from './quickAddEntries';
import { addExtractData } from '@/components/PropertiesPanel/ExtractWizard/extractWizardStore';

const RECENT_KEY = 'botream.quickAdd.recent';
const RECENT_LIMIT = 8;
/** Shown before anything is typed, after the recent ones. */
const STARTERS = ['browser:open', 'capture:click', 'capture:settext', 'capture:extract:wizard', 'excel:read', 'loop', 'if', 'set', 'log', 'delay', 'mail:send'];

function readRecent(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

function rememberRecent(key: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([key, ...readRecent().filter((other) => other !== key)].slice(0, RECENT_LIMIT)));
  } catch {
    // Private windows may refuse storage: the list just starts empty next time.
  }
}

/** Whether the quick add is open; Ctrl+K and the toolbar hint open it. */
export const useQuickAdd = create<{ open: boolean; setOpen: (open: boolean) => void }>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Ctrl+K anywhere on the editor page (not inside the code editor, which has its own Ctrl+K). */
export function useQuickAddShortcut(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k' && event.code !== 'KeyK') return;
      if ((event.target as HTMLElement | null)?.closest('.monaco-editor')) return;
      event.preventDefault();
      useQuickAdd.getState().setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}

/**
 * Ctrl+K: type what to do ("excel read", "click", "email") and press Enter: the command, with its
 * action chosen, goes after the selected block and its properties open. Ctrl+Enter adds and keeps
 * the box open, to add several in a row.
 */
export function QuickAdd() {
  const { message } = App.useApp();
  const open = useQuickAdd((state) => state.open);
  const setOpen = useQuickAdd((state) => state.setOpen);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const input = useRef<InputRef>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setRecent(readRecent());
  }, [open]);

  const results = useMemo(() => {
    if (query.trim()) return searchQuickAdd(query);
    const byKey = new Map(quickAddEntries().map((entry) => [entry.key, entry]));
    const keys = [...new Set([...recent, ...STARTERS])];
    return keys.map((key) => byKey.get(key)).filter((entry): entry is QuickAddEntry => entry !== undefined);
  }, [query, recent]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (entry: QuickAddEntry | undefined, keepOpen: boolean) => {
    if (!entry) return;
    if (entry.clause) {
      const problem = editorActions.addClauseNear(useEditorStore.getState().selectedId, entry.clause);
      if (problem) {
        message.info(problem);
        return;
      }
    } else if (entry.wizard === 'webExtract' || (entry.type === 'capture' && entry.params?.action === 'extract')) {
      // Extract data is made with its wizard; the properties panel opens it for the new block.
      addExtractData();
      keepOpen = false;
    } else {
      editorActions.add(entry.type, undefined, entry.params);
    }
    rememberRecent(entry.key);
    if (keepOpen) {
      setQuery('');
      setActive(0);
      setRecent(readRecent());
      input.current?.focus();
    } else {
      setOpen(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={() => setOpen(false)}
      footer={null}
      closable={false}
      width={640}
      style={{ top: 72 }}
      styles={{ body: { padding: 0 } }}
      afterOpenChange={(visible) => visible && input.current?.focus()}
      destroyOnHidden
    >
      <div className="p-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <Input
          ref={input}
          size="large"
          variant="borderless"
          prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
          placeholder={t('What should the task do? e.g. excel read, click, send email, loop')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((index) => Math.min(index + 1, results.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((index) => Math.max(index - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              choose(results[active], event.ctrlKey || event.metaKey);
            }
          }}
        />
      </div>
      <div ref={list} className="overflow-auto py-1" style={{ maxHeight: 420 }} role="listbox">
        {!query.trim() && results.length > 0 && (
          <div className="px-4 pt-1 pb-1" style={{ fontSize: 11.5, fontWeight: 600, color: palette.textSubtle, letterSpacing: 0.3 }}>
            {(recent.length > 0 ? t('Recent and frequent') : t('Frequent')).toLocaleUpperCase(getLocale())}
          </div>
        )}
        {results.map((entry, index) => (
          <div
            key={entry.key}
            data-index={index}
            role="option"
            aria-selected={index === active}
            className="mx-2 flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2"
            style={{ background: index === active ? palette.primarySoft : undefined }}
            onMouseEnter={() => setActive(index)}
            onClick={(event) => choose(entry, event.ctrlKey || event.metaKey)}
          >
            {entry.clause ? <ClauseIconTile type={entry.clause} size={26} /> : <CommandIconTile type={entry.type} size={26} icon={iconForParams(entry.type, entry.params)} />}
            <div className="min-w-0 flex-1">
              <div style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13.5 }}>{entry.label}</div>
              <div className="truncate" style={{ color: palette.textMuted, fontSize: 12.5 }}>
                {entry.detail}
              </div>
            </div>
            {index === active && <EnterOutlined style={{ color: palette.textSubtle }} />}
          </div>
        ))}
        {results.length === 0 && (
          <div className="px-4 py-8 text-center" style={{ color: palette.textSubtle }}>
            {t('Nothing matches “{query}”. Try another word, e.g. read, write, click, send.', { query })}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2" style={{ borderTop: `1px solid ${palette.border}`, color: palette.textSubtle, fontSize: 12 }}>
        <span>↑ ↓ {t('choose')}</span>
        <span>Enter {t('add after the selected block')}</span>
        <span>Ctrl+Enter {t('add and keep adding')}</span>
        <span>Esc {t('close')}</span>
      </div>
    </Modal>
  );
}
