import { Button, Input } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { formatDictionaryLiteral, parseDictionaryLiteral, type JsonScalar } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { KindSelect, ScalarInput } from './ScalarInput';
import { useSyncedValue } from './useSyncedValue';
import { coerce, isScalar, kindOf, rowId, type ScalarKind } from './valueModel';

interface Entry {
  id: string;
  key: string;
  kind: ScalarKind;
  value: JsonScalar;
}

function parse(value: string | undefined): Entry[] {
  const entries = value ? (parseDictionaryLiteral(value) ?? {}) : {};
  return Object.entries(entries)
    .filter((entry): entry is [string, JsonScalar] => isScalar(entry[1]))
    .map(([key, item]) => ({ id: rowId(), key, kind: kindOf(item), value: item }));
}

/** Rows without a key are still being typed and are left out; an empty dictionary is the default. */
function serialize(entries: Entry[]): string | undefined {
  const named = entries.filter((entry) => entry.key.trim() !== '');
  return named.length === 0 ? undefined : formatDictionaryLiteral(named.map((entry) => [entry.key.trim(), entry.value] as const));
}

interface DictionaryValueEditorProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** "Key" for dictionaries, "Field" for records. */
  keyLabel?: 'Key' | 'Field';
}

const KEY_TEXTS = {
  Key: {
    label: t('Key'),
    numbered: (number: number) => t('Key {number}', { number }),
    none: t('No keys yet'),
    twice: t('This key is used twice; the last one wins'),
    add: t('Add key'),
  },
  Field: {
    label: t('Field'),
    numbered: (number: number) => t('Field {number}', { number }),
    none: t('No fields yet'),
    twice: t('This field is used twice; the last one wins'),
    add: t('Add field'),
  },
} as const;

/** Key/value pairs; keys are unique (case-insensitive, as the agent reads them). */
export function DictionaryValueEditor({ value, onChange, keyLabel = 'Key' }: DictionaryValueEditorProps) {
  const [entries, setEntries] = useSyncedValue(value, parse, serialize, onChange);
  const texts = KEY_TEXTS[keyLabel];
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.key.trim().toLowerCase(), (counts.get(entry.key.trim().toLowerCase()) ?? 0) + 1);

  const change = (index: number, patch: Partial<Entry>) => setEntries(entries.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));

  return (
    <div className="flex flex-col gap-1.5">
      {entries.length === 0 && <div style={{ color: palette.textSubtle, fontSize: 13 }}>{texts.none}</div>}
      {entries.map((entry, index) => {
        const duplicate = entry.key.trim() !== '' && (counts.get(entry.key.trim().toLowerCase()) ?? 0) > 1;
        return (
          <div key={entry.id} className="flex items-center gap-1.5">
            <Input
              size="small"
              className="min-w-0 flex-1"
              aria-label={texts.numbered(index + 1)}
              placeholder={texts.label}
              status={duplicate ? 'error' : undefined}
              title={duplicate ? texts.twice : undefined}
              value={entry.key}
              onChange={(event) => change(index, { key: event.target.value })}
              style={{ fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 }}
            />
            <KindSelect size="small" label={entry.key ? t('Type of {name}', { name: entry.key }) : t('Type of value {number}', { number: index + 1 })} kind={entry.kind} onChange={(kind) => change(index, { kind, value: coerce(entry.value, kind) })} />
            <div className="min-w-0 flex-1">
              <ScalarInput size="small" label={entry.key ? t('Value of {name}', { name: entry.key }) : t('Value of row {number}', { number: index + 1 })} kind={entry.kind} value={entry.value} onChange={(next) => change(index, { value: next })} />
            </div>
            <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={entry.key ? t('Remove {name}', { name: entry.key }) : t('Remove row {number}', { number: index + 1 })} onClick={() => setEntries(entries.filter((_, i) => i !== index))} />
          </div>
        );
      })}
      <Button size="small" type="dashed" icon={<PlusOutlined />} className="self-start" onClick={() => setEntries([...entries, { id: rowId(), key: '', kind: 'text', value: '' }])}>
        {texts.add}
      </Button>
    </div>
  );
}
