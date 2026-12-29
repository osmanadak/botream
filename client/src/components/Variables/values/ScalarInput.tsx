import { Input, InputNumber, Select } from 'antd';
import type { JsonScalar } from '@botream/shared';
import { t } from '@/i18n';
import { SCALAR_KINDS, type ScalarKind } from './valueModel';

interface ScalarInputProps {
  kind: ScalarKind;
  value: JsonScalar;
  onChange: (value: JsonScalar) => void;
  placeholder?: string;
  size?: 'small' | 'middle';
  /** Accessible name, e.g. "Item 2". */
  label?: string;
}

/** One value of the kind's type: numbers cannot hold text, booleans are a true/false choice. */
export function ScalarInput({ kind, value, onChange, placeholder, size = 'middle', label }: ScalarInputProps) {
  switch (kind) {
    case 'number':
      return (
        <InputNumber<number>
          size={size}
          className="w-full"
          aria-label={label}
          placeholder={placeholder ?? '0'}
          value={typeof value === 'number' ? value : null}
          onChange={(next) => onChange(next ?? null)}
        />
      );
    case 'boolean':
      return (
        <Select<'true' | 'false' | undefined>
          size={size}
          className="w-full"
          aria-label={label}
          placeholder="true / false"
          allowClear
          value={typeof value === 'boolean' ? (String(value) as 'true' | 'false') : undefined}
          options={[
            { value: 'true', label: 'true' },
            { value: 'false', label: 'false' },
          ]}
          onChange={(next) => onChange(next === undefined ? null : next === 'true')}
        />
      );
    default:
      return (
        <Input
          size={size}
          aria-label={label}
          placeholder={placeholder ?? t('Text')}
          value={value === null ? '' : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

interface KindSelectProps {
  kind: ScalarKind;
  onChange: (kind: ScalarKind) => void;
  size?: 'small' | 'middle';
  label?: string;
}

export function KindSelect({ kind, onChange, size = 'middle', label }: KindSelectProps) {
  return <Select<ScalarKind> size={size} aria-label={label} value={kind} options={[...SCALAR_KINDS]} onChange={onChange} style={{ width: 104 }} popupMatchSelectWidth={false} />;
}
