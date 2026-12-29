import { useMemo, useState } from 'react';
import { Button, Empty, Input, Tooltip } from 'antd';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { findNode, referenceTo, type Command, type DeclaredVariable } from '@botream/shared';
import { useTaskVariables } from '@/hooks/useGlobalValues';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { AddVariableModal } from './AddVariableModal';
import { describeValue, variableTypeLabel } from './values/valueModel';

const SOURCE_LABELS: Record<string, string> = {
  set: 'Variable',
  input: 'Input',
  output: 'Output',
  loop: 'Loop variable',
};

function sourceLabel(variable: DeclaredVariable): string {
  return SOURCE_LABELS[variable.source] ?? variable.source.replace(/^(\w)/, (char) => char.toUpperCase());
}

function VariableRow({ variable, onClick, onDoubleClick }: { variable: DeclaredVariable; onClick?: () => void; onDoubleClick?: () => void }) {
  const preview = describeValue(variable.type, variable.initialValue);
  return (
    <Tooltip title={onClick ? t('Click to show where it is declared, double-click to edit') : undefined} placement="right" mouseEnterDelay={0.5}>
      <button
        type="button"
        disabled={!onClick}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        className="flex w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left enabled:cursor-pointer enabled:hover:bg-gray-100"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate" style={{ fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 13, color: '#b45309' }}>
            {referenceTo(variable.name)}
          </span>
          {preview && (
            <span className="truncate" style={{ color: palette.textSubtle, fontSize: 11 }}>
              {preview}
            </span>
          )}
        </span>
        {variable.type && (
          <span className="shrink-0 rounded px-1.5" style={{ background: '#f2f4f7', color: palette.textMuted, fontSize: 11 }}>
            {variableTypeLabel(variable.type)}
          </span>
        )}
      </button>
    </Tooltip>
  );
}

/** Lists every variable the task declares; click one to select its declaration, or add a new one. */
export function VariablesPanel() {
  const commands = useEditorStore((state) => state.commands);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ variable: DeclaredVariable; declaration?: Command } | null>(null);

  const variables = useTaskVariables(commands);
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase().replace(/\$/g, '');
    const visible = variables.filter((variable) => !needle || variable.name.toLowerCase().includes(needle));
    const order = ['Input', 'Output', 'Variable'];
    const byGroup = new Map<string, DeclaredVariable[]>();
    for (const variable of visible) {
      const group = variable.commandId ? sourceLabel(variable) : 'Built-in';
      const key = order.includes(group) ? group : group === 'Built-in' ? 'Built-in' : 'Other';
      byGroup.set(key, [...(byGroup.get(key) ?? []), variable]);
    }
    return [...order, 'Other', 'Built-in']
      .filter((key) => byGroup.has(key))
      .map((key) => ({ key, items: byGroup.get(key)! }));
  }, [variables, query]);

  const reveal = (variable: DeclaredVariable) => {
    if (!variable.commandId) return;
    const store = useEditorStore.getState();
    store.setMode('blocks');
    store.select(variable.commandId);
    window.setTimeout(() => document.querySelector(`[data-row-id="${variable.commandId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  };

  /** Built-ins have no declaration and cannot be edited. */
  const edit = (variable: DeclaredVariable) => {
    if (!variable.commandId) return;
    const node = findNode(commands, variable.commandId)?.node;
    const isDeclaration =
      node !== undefined && 'type' in node && ['set', 'input', 'output'].includes(node.type) && node.params.name === variable.name;
    setEditing({ variable, declaration: isDeclaration ? (node as Command) : undefined });
  };

  const groupTitle: Record<string, string> = {
    Input: t('INPUTS'),
    Output: t('OUTPUTS'),
    Variable: t('VARIABLES'),
    Other: t('FROM COMMANDS'),
    'Built-in': t('BUILT-IN'),
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-2 px-3 pt-3 pb-2">
        <Input
          allowClear
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
          placeholder={t('Search variables')}
        />
        <Tooltip title={t('Add variable')}>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)} aria-label={t('Add variable')} />
        </Tooltip>
      </div>
      <div className="flex-1 overflow-auto px-2 pb-4">
        {groups.map((group) => (
          <section key={group.key} className="mt-3">
            <div className="px-2 pb-1" style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', color: palette.textSubtle }}>
              {groupTitle[group.key]}
            </div>
            {group.items.map((variable) => (
              <VariableRow
                key={variable.name}
                variable={variable}
                onClick={variable.commandId ? () => reveal(variable) : undefined}
                onDoubleClick={variable.commandId ? () => edit(variable) : undefined}
              />
            ))}
          </section>
        ))}
        {variables.length <= 1 && !query && (
          <Empty
            className="mt-8"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={<span style={{ color: palette.textMuted, fontSize: 13 }}>{t('No variables yet')}</span>}
          >
            <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>
              {t('Add variable')}
            </Button>
          </Empty>
        )}
      </div>
      <AddVariableModal open={adding} existing={variables} onClose={() => setAdding(false)} />
      <AddVariableModal open={editing !== null} existing={variables} editing={editing ?? undefined} onClose={() => setEditing(null)} />
    </div>
  );
}
