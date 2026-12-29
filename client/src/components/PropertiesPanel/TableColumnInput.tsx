import { useMemo } from 'react';
import { AutoComplete, Select } from 'antd';
import { findNode, splitColumnList, variableParts, type DeclaredVariable, type ParamDefinition } from '@botream/shared';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 13 };

/**
 * The columns the task knows for the data tables named by the selected command's params (`--name:sales`,
 * `--with:$customers$`), e.g. from `set --type:datatable`, the Extract data wizard or a group by.
 */
export function useKnownTableColumns(tableParams: readonly string[], variables: readonly DeclaredVariable[]): string[] {
  const references = useEditorStore((state) => {
    const params = state.selectedId ? findNode(state.commands, state.selectedId)?.node.params : undefined;
    return tableParams.map((name) => params?.[name] ?? '').join('\u0000');
  });
  return useMemo(() => {
    const columns: string[] = [];
    for (const reference of references.split('\u0000')) {
      const name = /^\$?([A-Za-z_][A-Za-z0-9_]*)\$?$/.exec(reference.trim())?.[1]?.toLowerCase();
      const variable = name ? variables.find((candidate) => candidate.name.toLowerCase() === name) : undefined;
      if (!variable) continue;
      const parts = variableParts(variable);
      if (parts.shape !== 'table') continue;
      for (const column of parts.keys) if (!columns.some((known) => known.toLowerCase() === column.toLowerCase())) columns.push(column);
    }
    return columns;
  }, [references, variables]);
}

interface TableColumnInputProps {
  definition: ParamDefinition;
  value: string | undefined;
  variables: readonly DeclaredVariable[];
  onChange: (value: string | undefined) => void;
}

/**
 * A column of a data table (`datatable --column`, `--return`, `--on`), or several (`--columns:"Email, Name"`):
 * the table's known columns are offered, any other name can be typed (the table may have more columns
 * when the task runs).
 */
export function TableColumnInput({ definition, value, variables, onChange }: TableColumnInputProps) {
  const columns = useKnownTableColumns(definition.columnsOf ?? ['name'], variables);
  const options = columns.map((column) => ({ value: column, label: <span style={MONOSPACE}>{column}</span> }));

  if (definition.multiple) {
    return (
      <Select
        mode="tags"
        value={splitColumnList(value)}
        options={options}
        tokenSeparators={[',']}
        placeholder={columns.length > 0 ? t('Choose columns') : t('Type column names and press Enter')}
        notFoundContent={null}
        onChange={(next: string[]) => {
          const text = next.map((column) => column.trim()).filter(Boolean).join(', ');
          onChange(text === '' ? undefined : text);
        }}
        aria-label={t('Columns')}
      />
    );
  }
  return (
    <AutoComplete
      value={value}
      allowClear
      className="w-full"
      style={MONOSPACE}
      options={options}
      placeholder={columns.length > 0 ? t('Choose a column') : t('Column name')}
      // A chosen column still lists every other one.
      filterOption={(input, option) => !input || columns.includes(input) || String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
      onChange={(next: string) => onChange(next === '' ? undefined : next)}
      aria-label={t('Column')}
    />
  );
}
