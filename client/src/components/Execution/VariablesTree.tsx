import { useMemo } from 'react';
import { Empty, Tree, type TreeDataNode } from 'antd';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

export const MONOSPACE = "'Cascadia Code', Consolas, monospace";

function preview(value: unknown): { text: string; color: string } {
  if (value === null || value === undefined) return { text: 'null', color: palette.textSubtle };
  if (typeof value === 'string') return { text: JSON.stringify(value), color: '#0f766e' };
  if (typeof value === 'number') return { text: String(value), color: '#1d4ed8' };
  if (typeof value === 'boolean') return { text: String(value), color: '#7c3aed' };
  if (Array.isArray(value)) return { text: `list (${value.length})`, color: palette.textMuted };
  return { text: `record (${Object.keys(value).length})`, color: palette.textMuted };
}

function variableNodes(entries: [string, unknown][], path: string): TreeDataNode[] {
  return entries.map(([name, value]) => {
    const key = `${path}/${name}`;
    const { text, color } = preview(value);
    const children =
      value !== null && typeof value === 'object'
        ? variableNodes(Array.isArray(value) ? value.map((item, index) => [`[${index}]`, item] as [string, unknown]) : Object.entries(value), key)
        : undefined;
    return {
      key,
      isLeaf: !children || children.length === 0,
      children,
      title: (
        <span style={{ fontFamily: MONOSPACE, fontSize: 12 }}>
          <span style={{ color: palette.textStrong }}>{name}</span>
          <span style={{ color: palette.textSubtle }}> = </span>
          <span style={{ color, wordBreak: 'break-all' }}>{text}</span>
        </span>
      ),
    };
  });
}

/** A task's variables as a tree (records and lists open), as the debugger and the failure page show them. */
export function VariablesTree({ variables, emptyText = t('No variables yet') }: { variables: Record<string, unknown>; emptyText?: string }) {
  const treeData = useMemo(() => variableNodes(Object.entries(variables), ''), [variables]);
  if (treeData.length === 0) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
  return <Tree treeData={treeData} selectable={false} blockNode className="px-2 py-1" />;
}
