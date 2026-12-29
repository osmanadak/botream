import { useState, type ReactNode } from 'react';
import { Button, DatePicker, Input, InputNumber, Radio, Tooltip } from 'antd';
import { CloseOutlined, CodeOutlined, TableOutlined, UnorderedListOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  checkTypedValue,
  isVariableReference,
  parseDataTableLiteral,
  parseDictionaryLiteral,
  parseListLiteral,
  type DeclaredVariable,
  type VariableType,
} from '@botream/shared';
import { VariablePickerModal } from '@/components/PropertiesPanel/VariablePickerModal';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { DataTableEditorModal } from './DataTableEditorModal';
import { DictionaryValueEditor } from './DictionaryValueEditor';
import { ListValueEditor } from './ListValueEditor';
import { allScalars, describeValue } from './valueModel';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };
const DATETIME_FORMAT = 'YYYY-MM-DD HH:mm:ss';

/** Types with a dedicated editor; others (string, file, …) are plain text. */
export const EDITABLE_TYPES: readonly VariableType[] = ['number', 'boolean', 'datetime', 'list', 'dictionary', 'record', 'datatable'];

interface TypedValueInputProps {
  type: VariableType;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  variables: readonly DeclaredVariable[];
  /** False where only a value itself fits (global values): no $variable$ button. */
  allowVariables?: boolean;
}

/** Whether the visual editor can show this value; nested JSON (e.g. a list of lists) is edited as text. */
function fitsEditor(type: VariableType, value: string | undefined): boolean {
  const text = value?.trim();
  if (!text) return true;
  switch (type) {
    case 'list': {
      const items = parseListLiteral(text);
      return items !== null && allScalars(items);
    }
    case 'dictionary':
    case 'record': {
      const entries = parseDictionaryLiteral(text);
      return entries !== null && allScalars(Object.values(entries));
    }
    case 'datatable':
      return parseDataTableLiteral(text) !== null;
    default:
      return true;
  }
}

/**
 * The initial value of a typed variable, edited the way its type needs: numbers only take
 * numbers, booleans are a true/false choice, dates come from a picker (or "now"), lists,
 * dictionaries and data tables get row editors (or JSON text). Any of them can instead take
 * another variable ($name$), converted when the task runs.
 */
export function TypedValueInput({ type, value, onChange, variables, allowVariables = true }: TypedValueInputProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [asText, setAsText] = useState(() => !fitsEditor(type, value));
  const trimmed = value?.trim() ?? '';
  const isReference = trimmed !== '' && isVariableReference(trimmed);
  const isCollection = type === 'list' || type === 'dictionary' || type === 'record' || type === 'datatable';
  const textMode = isCollection && (asText || !fitsEditor(type, value));
  const problem = value === undefined ? null : checkTypedValue(type, value);

  const variableButton = (
    <Tooltip title={t('Use the value of another variable')}>
      <Button size="small" type="text" onClick={() => setPickerOpen(true)} style={{ ...MONOSPACE, color: palette.textSubtle }} aria-label={t('Use a variable')}>
        $
      </Button>
    </Tooltip>
  );

  let editor: ReactNode;
  if (isReference) {
    editor = (
      <Input
        readOnly
        value={trimmed}
        style={{ ...MONOSPACE, color: '#b45309' }}
        suffix={
          <Tooltip title={t('Enter a value instead')}>
            <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('Clear variable')} onClick={() => onChange(undefined)} />
          </Tooltip>
        }
      />
    );
  } else if (textMode) {
    editor = (
      <Input.TextArea
        autoSize={{ minRows: 2, maxRows: 10 }}
        value={value}
        status={problem ? 'error' : undefined}
        placeholder={type === 'list' ? '["a", "b", 3]' : type === 'datatable' ? '{"columns": ["Name"], "rows": [["Ali"]]}' : '{"name": "Ali"}'}
        onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
        style={MONOSPACE}
      />
    );
  } else {
    switch (type) {
      case 'number':
        editor = (
          <InputNumber<string>
            stringMode
            className="w-full"
            placeholder="0"
            value={value ?? null}
            onChange={(next) => onChange(next === null || next === '' ? undefined : String(next))}
          />
        );
        break;
      case 'boolean':
        editor = (
          <Radio.Group
            optionType="button"
            buttonStyle="solid"
            value={trimmed === 'true' ? 'true' : trimmed === 'false' ? 'false' : undefined}
            onChange={(event) => onChange(event.target.value as string)}
            options={[
              { value: 'true', label: t('True') },
              { value: 'false', label: t('False') },
            ]}
          />
        );
        break;
      case 'datetime': {
        const isNow = trimmed === '' || trimmed.toLowerCase() === 'now';
        const parsed = isNow ? null : dayjs(trimmed);
        editor = (
          <div className="flex flex-col gap-2">
            <Radio.Group
              value={isNow ? 'now' : 'fixed'}
              onChange={(event) => onChange(event.target.value === 'now' ? 'now' : dayjs().startOf('minute').format(DATETIME_FORMAT))}
              options={[
                { value: 'now', label: t('When the command runs (now)') },
                { value: 'fixed', label: t('A fixed date and time') },
              ]}
            />
            {!isNow && (
              <DatePicker
                showTime
                className="w-full"
                format={DATETIME_FORMAT}
                value={parsed?.isValid() ? parsed : null}
                onChange={(next) => onChange(next ? next.format(DATETIME_FORMAT) : 'now')}
              />
            )}
          </div>
        );
        break;
      }
      case 'list':
        editor = <ListValueEditor value={value} onChange={onChange} />;
        break;
      case 'dictionary':
      case 'record':
        editor = <DictionaryValueEditor value={value} onChange={onChange} keyLabel={type === 'record' ? 'Field' : 'Key'} />;
        break;
      case 'datatable':
        editor = (
          <div className="flex items-center gap-2">
            <Button icon={<TableOutlined />} onClick={() => setTableOpen(true)}>
              {trimmed ? t('Edit table') : t('Create table')}
            </Button>
            <span style={{ color: palette.textMuted, fontSize: 13 }}>{describeValue('datatable', value) ?? t('Empty table')}</span>
          </div>
        );
        break;
      default:
        editor = <Input value={value} onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)} />;
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">{editor}</div>
        {!isReference && allowVariables && variableButton}
      </div>
      {isCollection && !isReference && (
        <div className="flex items-center gap-2">
          <Button
            size="small"
            type="link"
            className="px-0"
            icon={textMode ? <UnorderedListOutlined /> : <CodeOutlined />}
            disabled={textMode && !fitsEditor(type, value)}
            onClick={() => setAsText(!textMode)}
          >
            {textMode ? t('Use the editor') : t('Edit as JSON')}
          </Button>
          {textMode && !fitsEditor(type, value) && problem === null && (
            <span style={{ color: palette.textSubtle, fontSize: 12 }}>{t('Nested values can only be edited as JSON')}</span>
          )}
        </div>
      )}
      {problem && <div style={{ color: palette.danger, fontSize: 12 }}>{problem}</div>}
      <VariablePickerModal open={pickerOpen} variables={variables} onPick={(reference) => onChange(reference)} onClose={() => setPickerOpen(false)} />
      {type === 'datatable' && <DataTableEditorModal open={tableOpen} value={value} onSave={onChange} onClose={() => setTableOpen(false)} />}
    </div>
  );
}
