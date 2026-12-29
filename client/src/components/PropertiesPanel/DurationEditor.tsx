import { useState } from 'react';
import { Button, Input, InputNumber, Select, Space, Tooltip } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { isVariableReference, NUMBER_LITERAL, type CommandParams } from '@botream/shared';
import { t } from '@/i18n';
import type { ParamPatch } from './elementProperties';

type Unit = 'seconds' | 'milliseconds';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace" };

interface DurationEditorProps {
  params: CommandParams;
  onChange: (patch: ParamPatch) => void;
}

/**
 * `delay`: one duration and its unit. The number goes into --seconds or --milliseconds,
 * whichever unit is chosen (the other is cleared), so `delay --milliseconds:500` and
 * `delay --seconds:2` stay as they were written.
 */
export function DurationEditor({ params, onChange }: DurationEditorProps) {
  const written: Unit | undefined = params.milliseconds !== undefined ? 'milliseconds' : params.seconds !== undefined ? 'seconds' : undefined;
  // Before a value is entered, the unit is only a choice here.
  const [chosen, setChosen] = useState<Unit>('seconds');
  const unit = written ?? chosen;
  const value = params[unit];

  const write = (next: string | undefined, nextUnit: Unit = unit) =>
    onChange({ seconds: nextUnit === 'seconds' ? next : undefined, milliseconds: nextUnit === 'milliseconds' ? next : undefined });

  const unitSelect = (
    <Select<Unit>
      value={unit}
      style={{ width: 132 }}
      options={[
        { value: 'seconds', label: t('Seconds') },
        { value: 'milliseconds', label: t('Milliseconds') },
      ]}
      onChange={(next) => {
        setChosen(next);
        // The number stays; it now counts in the other unit.
        if (value !== undefined) write(value, next);
      }}
      aria-label={t('Unit')}
    />
  );

  // A $variable$ written in the code editor is kept as text.
  if (value !== undefined && !NUMBER_LITERAL.test(value)) {
    return (
      <Space.Compact className="w-full">
        <Input
          value={value}
          status={isVariableReference(value) ? undefined : 'error'}
          style={{ ...MONOSPACE, color: isVariableReference(value) ? '#b45309' : undefined }}
          onChange={(event) => write(event.target.value || undefined)}
          suffix={
            <Tooltip title={t('Enter a number instead')}>
              <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('Clear')} onClick={() => write(undefined)} />
            </Tooltip>
          }
        />
        {unitSelect}
      </Space.Compact>
    );
  }

  return (
    <Space.Compact className="w-full">
      <InputNumber<string>
        stringMode
        min="0"
        className="w-full"
        value={value ?? null}
        placeholder={unit === 'seconds' ? t('e.g. 2') : t('e.g. 500')}
        onChange={(next) => write(next ?? undefined)}
        aria-label={t('Duration')}
      />
      {unitSelect}
    </Space.Compact>
  );
}
