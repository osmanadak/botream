import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import {
  formatHumanTaskFields,
  HUMAN_TASK_RESULT_KEYS,
  parseHumanTaskFields,
  type CommandParams,
  type HumanTaskField,
  type HumanTaskFieldType,
} from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import type { ParamPatch } from './elementProperties';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };
/** As parseHumanTaskFields accepts them: the name becomes $result.Name$. */
const FIELD_NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

const TYPE_OPTIONS: { value: HumanTaskFieldType; label: string }[] = [
  { value: 'text', label: t('Text') },
  { value: 'multiline', label: t('Multi-line text') },
  { value: 'number', label: t('Number') },
  { value: 'date', label: t('Date') },
  { value: 'boolean', label: t('Yes / no') },
  { value: 'choice', label: t('Choice list') },
];

interface HumanTaskFormEditorProps {
  params: CommandParams;
  onChange: (patch: ParamPatch) => void;
}

/** What a field's name may not be, or null when it is fine. */
function nameProblem(field: HumanTaskField, fields: readonly HumanTaskField[]): string | null {
  const name = field.name.trim();
  if (!name) return null;
  if (!FIELD_NAME.test(name)) return t('Letters, digits and _ only; it becomes $result.Name$');
  if ((HUMAN_TASK_RESULT_KEYS as readonly string[]).includes(name)) return t('{name} is part of the result itself; choose another name', { name });
  if (fields.filter((other) => other.name.trim().toLowerCase() === name.toLowerCase()).length > 1) return t('Two fields have this name');
  return null;
}

/**
 * The form of `humantask` as a list of fields — name, type, choices, required, read-only —
 * instead of typing `--fields:"InvoiceNo, Total:number, …"` with --required and --readonly
 * repeating the names. Writes those three params together; a form written by hand that cannot
 * be read is shown as text to fix.
 */
export function HumanTaskFormEditor({ params, onChange }: HumanTaskFormEditorProps) {
  const text = params.fields ?? '';
  const parsed = text.trim() ? parseHumanTaskFields(text, params.required, params.readonly) : { fields: [] as HumanTaskField[] };
  // Rows being edited (a new field has no name yet, so it is not in --fields); null: as the params say.
  const [draft, setDraft] = useState<HumanTaskField[] | null>(null);
  const [asText, setAsText] = useState(false);
  const written = useRef<string | undefined>(undefined);

  // Changed elsewhere (code editor, undo): show what the params say.
  useEffect(() => {
    if (params.fields !== written.current) setDraft(null);
  }, [params.fields]);

  const fields = draft ?? ('fields' in parsed ? parsed.fields : []);
  const result = params.output?.trim() || 'result';

  const update = (next: HumanTaskField[]) => {
    setDraft(next);
    const formatted = formatHumanTaskFields(next);
    written.current = formatted.fields;
    onChange({ fields: formatted.fields, required: formatted.required, readonly: formatted.readonly });
  };
  const change = (index: number, patch: Partial<HumanTaskField>) => update(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));

  // A form that cannot be read (written by hand) is fixed as text; one being edited here stays a list
  // (a new choice field has no options yet).
  const unreadable = 'error' in parsed && draft === null;
  if (asText || unreadable) {
    return (
      <div className="flex flex-col gap-2">
        {'error' in parsed && <Alert type="warning" showIcon className="py-1" message={<span style={{ fontSize: 12 }}>{parsed.error}</span>} />}
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 8 }}
          value={text}
          style={MONOSPACE}
          placeholder="InvoiceNo, Total:number, Date:date, Status:choice(Open|Closed)"
          onChange={(event) => onChange({ fields: event.target.value || undefined })}
          aria-label={t('Form fields as text')}
        />
        <div style={{ color: palette.textSubtle, fontSize: 12 }}>
          {t('Name[:type], comma separated; types text, multiline, number, date, boolean, choice(A|B).')}
        </div>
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
        {fields.length === 0 && (
          <div className="px-3 py-3" style={{ color: palette.textSubtle, fontSize: 12 }}>
            {t('The form has no fields yet. Add the values the person checks or fills in.')}
          </div>
        )}
        {fields.map((field, index) => {
          const problem = nameProblem(field, fields);
          return (
            <div key={index} className="flex flex-col gap-1.5 px-2.5 py-2" style={{ borderTop: index > 0 ? `1px solid ${palette.border}` : undefined }}>
              <div className="flex items-center gap-2">
                <Input
                  size="small"
                  value={field.name}
                  placeholder={t('Field name, e.g. Total')}
                  status={problem ? 'error' : undefined}
                  onChange={(event) => change(index, { name: event.target.value })}
                  style={{ ...MONOSPACE, flex: 1, minWidth: 0 }}
                  autoFocus={field.name === '' && index === fields.length - 1}
                  aria-label={t('Field name')}
                />
                <Select<HumanTaskFieldType>
                  size="small"
                  value={field.type}
                  options={TYPE_OPTIONS}
                  popupMatchSelectWidth={false}
                  onChange={(type) => change(index, { type, ...(type === 'choice' ? { options: field.options ?? [] } : { options: undefined }) })}
                  style={{ width: 128 }}
                  aria-label={t('Field type')}
                />
                <Tooltip title={t('Remove field')}>
                  <Button size="small" type="text" icon={<DeleteOutlined />} aria-label={t('Remove field')} onClick={() => update(fields.filter((_, i) => i !== index))} />
                </Tooltip>
              </div>
              {problem && <div style={{ color: palette.danger, fontSize: 12 }}>{problem}</div>}
              {field.type === 'choice' && (
                <Select
                  mode="tags"
                  size="small"
                  value={field.options ?? []}
                  tokenSeparators={['|', ',']}
                  open={false}
                  suffixIcon={null}
                  placeholder={t('Type an option and press Enter')}
                  status={(field.options ?? []).length === 0 ? 'warning' : undefined}
                  onChange={(options: string[]) => change(index, { options: options.map((option) => option.trim()).filter(Boolean) })}
                  aria-label={t('Options of {field}', { field: field.name || t('the field') })}
                />
              )}
              <div className="flex flex-wrap items-center gap-x-4" style={{ fontSize: 12 }}>
                <Checkbox checked={field.required} onChange={(event) => change(index, { required: event.target.checked })} style={{ fontSize: 12 }}>
                  {t('Required')}
                </Checkbox>
                <Tooltip title={t('Shown with the value the task gives it, but cannot be changed')}>
                  <Checkbox checked={field.readonly} onChange={(event) => change(index, { readonly: event.target.checked })} style={{ fontSize: 12 }}>
                    {t('Read-only')}
                  </Checkbox>
                </Tooltip>
                {field.name.trim() && !problem && (
                  <code className="ml-auto" style={{ ...MONOSPACE, color: '#b45309' }}>
                    ${result}.{field.name.trim()}$
                  </code>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button size="small" icon={<PlusOutlined />} onClick={() => update([...fields, { name: '', type: 'text', required: false, readonly: false }])}>
          {t('Add field')}
        </Button>
        <Button size="small" type="link" className="px-0" onClick={() => setAsText(true)}>
          {t('Edit as text')}
        </Button>
      </div>
    </div>
  );
}
