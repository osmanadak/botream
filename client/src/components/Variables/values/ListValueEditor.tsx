import { Button, Tooltip } from 'antd';
import { ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { formatListLiteral, parseListLiteral, type JsonScalar } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { KindSelect, ScalarInput } from './ScalarInput';
import { useSyncedValue } from './useSyncedValue';
import { coerce, isScalar, kindOf, rowId, type ScalarKind } from './valueModel';

interface Item {
  id: string;
  kind: ScalarKind;
  value: JsonScalar;
}

function parse(value: string | undefined): Item[] {
  const items = value ? (parseListLiteral(value) ?? []) : [];
  return items.filter(isScalar).map((item) => ({ id: rowId(), kind: kindOf(item), value: item }));
}

/** An empty list is the default, so it is written as "no value". */
const serialize = (items: Item[]): string | undefined => (items.length === 0 ? undefined : formatListLiteral(items.map((item) => item.value)));

interface ListValueEditorProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

/** Items of a list, each with its own type (text, number or boolean). */
export function ListValueEditor({ value, onChange }: ListValueEditorProps) {
  const [items, setItems] = useSyncedValue(value, parse, serialize, onChange);
  const lastKind = items.at(-1)?.kind ?? 'text';

  const change = (index: number, patch: Partial<Item>) => setItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const moveUp = (index: number) => {
    const next = items.slice();
    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
    setItems(next);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {items.length === 0 && <div style={{ color: palette.textSubtle, fontSize: 13 }}>{t('Empty list')}</div>}
      {items.map((item, index) => (
        <div key={item.id} className="flex items-center gap-1.5">
          <span className="w-5 shrink-0 text-right" style={{ color: palette.textSubtle, fontSize: 12, fontFamily: "'Cascadia Code', Consolas, monospace" }}>
            {index}
          </span>
          <KindSelect size="small" label={t('Type of item {number}', { number: index })} kind={item.kind} onChange={(kind) => change(index, { kind, value: coerce(item.value, kind) })} />
          <div className="min-w-0 flex-1">
            <ScalarInput size="small" label={t('Item {number}', { number: index })} kind={item.kind} value={item.value} onChange={(next) => change(index, { value: next })} />
          </div>
          <Tooltip title={t('Move up')}>
            <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={index === 0} aria-label={t('Move item {number} up', { number: index })} onClick={() => moveUp(index)} />
          </Tooltip>
          <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={t('Remove item {number}', { number: index })} onClick={() => setItems(items.filter((_, i) => i !== index))} />
        </div>
      ))}
      <Button
        size="small"
        type="dashed"
        icon={<PlusOutlined />}
        className="self-start"
        onClick={() => setItems([...items, { id: rowId(), kind: lastKind, value: coerce(null, lastKind) }])}
      >
        {t('Add item')}
      </Button>
    </div>
  );
}
