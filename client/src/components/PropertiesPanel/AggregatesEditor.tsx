import { useEffect, useRef, useState } from 'react';
import { Alert, AutoComplete, Button, Input, Select, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import {
  defaultAggregateName,
  formatTableAggregates,
  parseTableAggregates,
  type CommandParams,
  type DeclaredVariable,
  type TableAggregate,
  type TableAggregateFunction,
} from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import type { ParamPatch } from './elementProperties';
import { useKnownTableColumns } from './TableColumnInput';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };

const FUNCTION_OPTIONS: { value: TableAggregateFunction; label: string }[] = [
  { value: 'sum', label: t('Sum') },
  { value: 'count', label: t('Count') },
  { value: 'avg', label: t('Average') },
  { value: 'min', label: t('Smallest') },
  { value: 'max', label: t('Largest') },
  { value: 'first', label: t('First value') },
  { value: 'last', label: t('Last value') },
];

interface AggregatesEditorProps {
  params: CommandParams;
  variables: readonly DeclaredVariable[];
  onChange: (patch: ParamPatch) => void;
}

/**
 * `datatable --action:groupby --aggregates` as rows — the new column's name, the calculation and the
 * column it reads — instead of typing `Total=sum(Amount), Orders=count()`. Writes the same text; text
 * written by hand that cannot be read is shown as text to fix.
 */
export function AggregatesEditor({ params, variables, onChange }: AggregatesEditorProps) {
  const text = params.aggregates ?? '';
  const parsed = text.trim() ? parseTableAggregates(text) : { aggregates: [] as TableAggregate[] };
  // Rows being edited (a new row has no column yet); null: as the param says.
  const [draft, setDraft] = useState<TableAggregate[] | null>(null);
  const [asText, setAsText] = useState(false);
  const written = useRef<string | undefined>(undefined);
  const columns = useKnownTableColumns(['name'], variables);
  const columnOptions = columns.map((column) => ({ value: column }));

  // Changed elsewhere (code editor, undo): show what the param says.
  useEffect(() => {
    if (params.aggregates !== written.current) setDraft(null);
  }, [params.aggregates]);

  const rows = draft ?? ('aggregates' in parsed ? parsed.aggregates : []);

  const update = (next: TableAggregate[]) => {
    setDraft(next);
    const formatted = formatTableAggregates(next);
    written.current = formatted || undefined;
    onChange({ aggregates: formatted || undefined });
  };
  const change = (index: number, patch: Partial<TableAggregate>) => update(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const unreadable = 'error' in parsed && draft === null;
  if (asText || unreadable) {
    return (
      <div className="flex flex-col gap-2">
        {'error' in parsed && <Alert type="warning" showIcon className="py-1" message={<span style={{ fontSize: 12 }}>{parsed.error}</span>} />}
        <Input.TextArea
          autoSize={{ minRows: 1, maxRows: 6 }}
          value={text}
          style={MONOSPACE}
          placeholder="Total=sum(Amount), Orders=count()"
          onChange={(event) => onChange({ aggregates: event.target.value || undefined })}
          aria-label={t('Calculations as text')}
        />
        <div style={{ color: palette.textSubtle, fontSize: 12 }}>{t('Name=function(Column), comma separated; functions sum, count, avg, min, max, first, last.')}</div>
        {!unreadable && (
          <Button size="small" type="link" className="self-start px-0" onClick={() => setAsText(false)}>
            {t('Edit as a list')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-lg" style={{ border: `1px solid ${palette.border}` }}>
        {rows.length === 0 && (
          <div className="px-3 py-3" style={{ color: palette.textSubtle, fontSize: 12 }}>
            {t('No calculations: each group gives one row with the group columns. Add a total, a count or an average.')}
          </div>
        )}
        {rows.map((row, index) => (
          <div key={index} className="flex flex-col gap-1.5 px-2.5 py-2" style={{ borderTop: index > 0 ? `1px solid ${palette.border}` : undefined }}>
            <div className="flex items-center gap-2">
              <Select<TableAggregateFunction>
                size="small"
                value={row.function}
                options={FUNCTION_OPTIONS}
                popupMatchSelectWidth={false}
                onChange={(fn) => change(index, { function: fn })}
                style={{ width: 120 }}
                aria-label={t('Calculation')}
              />
              <AutoComplete
                size="small"
                value={row.column}
                options={columnOptions}
                placeholder={row.function === 'count' ? t('All rows') : t('Column')}
                filterOption={(input, option) => !input || columns.includes(input) || String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
                onChange={(column: string) => change(index, { column })}
                style={{ ...MONOSPACE, flex: 1, minWidth: 0 }}
                aria-label={t('Column')}
              />
              <Tooltip title={t('Remove calculation')}>
                <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={t('Remove calculation')} onClick={() => update(rows.filter((_, i) => i !== index))} />
              </Tooltip>
            </div>
            <div className="flex items-center gap-2" style={{ fontSize: 12 }}>
              <span style={{ color: palette.textSubtle }}>{t('Result column')}</span>
              <Input
                size="small"
                value={row.name}
                placeholder={defaultAggregateName(row.function, row.column)}
                onChange={(event) => change(index, { name: event.target.value })}
                style={{ ...MONOSPACE, flex: 1, minWidth: 0 }}
                aria-label={t('Result column')}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button size="small" icon={<PlusOutlined />} onClick={() => update([...rows, { name: '', function: rows.length === 0 ? 'sum' : 'count', column: '' }])}>
          {t('Add calculation')}
        </Button>
        <Button size="small" type="link" className="px-0" onClick={() => setAsText(true)}>
          {t('Edit as text')}
        </Button>
      </div>
    </div>
  );
}
