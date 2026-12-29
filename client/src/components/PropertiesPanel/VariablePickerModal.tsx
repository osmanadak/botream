import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AutoComplete, Button, Checkbox, Empty, Input, InputNumber, Modal, Radio, type InputRef } from 'antd';
import { PlusOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons';
import { referenceTo, variableParts, type DeclaredVariable, type VariableShape, type VariableType } from '@botream/shared';
import { AddVariableModal } from '@/components/Variables/AddVariableModal';
import { variableTypeFits, variableTypeLabel } from '@/components/Variables/values/valueModel';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace" };
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Which part of a variable to insert. */
type Part = 'whole' | 'item' | 'key' | 'cell' | 'row' | 'count' | 'length';

const PART_OPTIONS: Record<VariableShape, { value: Part; label: string }[]> = {
  list: [
    { value: 'whole', label: t('The whole list') },
    { value: 'item', label: t('One item') },
    { value: 'count', label: t('Number of items') },
  ],
  keyed: [
    { value: 'whole', label: t('The whole value') },
    { value: 'key', label: t('One key / field') },
    { value: 'count', label: t('Number of keys') },
  ],
  table: [
    { value: 'whole', label: t('The whole table') },
    { value: 'cell', label: t('One cell') },
    { value: 'row', label: t('One row (record)') },
    { value: 'count', label: t('Number of rows') },
  ],
  text: [
    { value: 'whole', label: t('The text') },
    { value: 'length', label: t('Its length') },
  ],
  value: [],
};

/** The reference for a part, or null while its details are incomplete. */
function buildReference(name: string, part: Part, index: number | null, key: string): string | null {
  switch (part) {
    case 'whole':
      return referenceTo(name);
    case 'item':
    case 'row':
      return index === null ? null : referenceTo(name, `[${index}]`);
    case 'key':
      return FIELD_NAME.test(key) ? referenceTo(name, `.${key}`) : null;
    case 'cell':
      return index === null || !FIELD_NAME.test(key) ? null : referenceTo(name, `[${index}].${key}`);
    case 'count':
      return referenceTo(name, '.Count');
    case 'length':
      return referenceTo(name, '.Length');
  }
}

interface VariablePickerModalProps {
  open: boolean;
  variables: readonly DeclaredVariable[];
  /** `reference` is what to insert: `$name$`, or a part such as `$items[0]$` / `$order.Total$`. */
  onPick: (reference: string, variable: DeclaredVariable) => void;
  onClose: () => void;
  /** Only whole variables (fields that name a variable). */
  wholeOnly?: boolean;
  /** The type the field expects: only variables of it are listed (the others behind "Show all"), and a new variable gets it. */
  type?: VariableType;
}

/**
 * Keyboard-friendly variable chooser (F2). ↑/↓ to move, Enter to insert. For lists, dictionaries,
 * records and data tables → (or a click) opens the details: an item by index, a key or field,
 * a table cell, a count. **New variable** declares one (named after the search when nothing
 * matched) and inserts it; the selected command stays selected.
 */
export function VariablePickerModal({ open, variables, onPick, onClose, wholeOnly = false, type }: VariablePickerModalProps) {
  const [showAll, setShowAll] = useState(false);
  const hasOtherTypes = type !== undefined && variables.some((variable) => !variableTypeFits(type, variable.type));
  const listed = useMemo(() => (type && !showAll ? variables.filter((variable) => variableTypeFits(type, variable.type)) : variables), [variables, type, showAll]);
  const typeName = type ? variableTypeLabel(type).toLocaleLowerCase(getLocale()) : '';
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [chosen, setChosen] = useState<DeclaredVariable | null>(null);
  const [part, setPart] = useState<Part>('whole');
  const [index, setIndex] = useState<number | null>(0);
  const [key, setKey] = useState('');
  const searchRef = useRef<InputRef>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setChosen(null);
    setShowAll(false);
    // Focus after the modal animation has attached the input.
    const handle = window.setTimeout(() => searchRef.current?.focus(), 50);
    return () => window.clearTimeout(handle);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase().replace(/\$/g, '');
    return needle ? listed.filter((variable) => variable.name.toLowerCase().includes(needle)) : listed;
  }, [query, listed]);

  const partsOf = (variable: DeclaredVariable) => (wholeOnly ? { shape: 'value' as const, keys: [] } : variableParts(variable));
  const hasDetails = (variable: DeclaredVariable) => PART_OPTIONS[partsOf(variable).shape].length > 0;

  const pick = (variable: DeclaredVariable, reference = referenceTo(variable.name)) => {
    onPick(reference, variable);
    onClose();
  };

  const showDetails = (variable: DeclaredVariable) => {
    const { shape, keys } = partsOf(variable);
    setChosen(variable);
    // Start where most people want to go: an item, a field, a cell.
    setPart(shape === 'list' ? 'item' : shape === 'keyed' ? 'key' : shape === 'table' ? 'cell' : 'whole');
    setIndex(0);
    setKey(keys[0] ?? '');
  };

  /** What was searched for, when it can name a new variable and no variable has that name. */
  const newName = FIELD_NAME.test(query.trim()) && !variables.some((variable) => variable.name.toLowerCase() === query.trim().toLowerCase()) ? query.trim() : '';

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && filtered.length === 0 && newName) {
      event.preventDefault();
      setCreating(true);
      return;
    }
    const variable = filtered[active];
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, filtered.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === 'ArrowRight' && variable && hasDetails(variable)) {
      event.preventDefault();
      showDetails(variable);
    } else if (event.key === 'Enter' && variable) {
      event.preventDefault();
      pick(variable);
    }
  };

  const parts = chosen ? partsOf(chosen) : null;
  const reference = chosen ? buildReference(chosen.name, part, index, key.trim()) : null;

  return (
    <Modal open={open} onCancel={onClose} footer={null} title={t('Insert variable')} width={chosen ? 720 : 440} destroyOnHidden>
      <div className="flex gap-4">
        <div className="min-w-0 flex-1" style={{ maxWidth: chosen ? 320 : undefined }}>
          <Input
            ref={searchRef}
            value={query}
            prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
            placeholder={t('Search variables')}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <div className="mt-3 max-h-80 overflow-auto" role="listbox">
            {filtered.length === 0 && !newName && (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={type && !showAll && !query.trim() ? t('No {type} variables yet', { type: typeName }) : t('No matching variables')}
              />
            )}
            {filtered.length === 0 && newName && (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 px-3 py-2 text-left"
                style={{ background: palette.primarySoft, color: palette.primary }}
              >
                <PlusOutlined /> {t('Create')} <span style={{ ...MONOSPACE, fontWeight: 500 }}>{referenceTo(newName)}</span>
              </button>
            )}
            {filtered.map((variable, position) => {
              const details = hasDetails(variable);
              const isChosen = chosen?.name === variable.name;
              return (
                <button
                  key={variable.name}
                  type="button"
                  role="option"
                  aria-selected={position === active}
                  onMouseEnter={() => setActive(position)}
                  onClick={() => (details ? showDetails(variable) : pick(variable))}
                  onDoubleClick={() => pick(variable)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 px-3 py-2 text-left"
                  style={{ background: isChosen || position === active ? palette.primarySoft : 'transparent' }}
                >
                  <span style={{ ...MONOSPACE, color: '#b45309', fontWeight: 500 }}>{referenceTo(variable.name)}</span>
                  <span className="flex items-center gap-2" style={{ color: palette.textSubtle, fontSize: 12 }}>
                    {[variable.type ? variableTypeLabel(variable.type) : undefined, variable.source].filter(Boolean).join(' · ')}
                    {details && <RightOutlined style={{ fontSize: 10 }} />}
                  </span>
                </button>
              );
            })}
          </div>
          {hasOtherTypes && (
            <Checkbox className="mt-2" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} style={{ fontSize: 12 }}>
              {t('Show all variables, not only {type}', { type: typeName })}
            </Checkbox>
          )}
          <div className="mt-3 flex items-center justify-between gap-2">
            <span style={{ color: palette.textSubtle, fontSize: 12 }}>{t('↑ ↓ to navigate · Enter to insert · → for items and keys')}</span>
            <Button size="small" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
              {t('New variable')}
            </Button>
          </div>
        </div>

        {chosen && parts && (
          <div className="flex-1 rounded-lg p-4" style={{ background: '#f9fafb', border: `1px solid ${palette.border}` }}>
            <div className="mb-3" style={{ fontWeight: 600, color: palette.textStrong }}>
              {t('Insert from')} <span style={{ ...MONOSPACE, color: '#b45309' }}>{referenceTo(chosen.name)}</span>
            </div>
            <Radio.Group className="flex flex-col gap-1.5" value={part} onChange={(event) => setPart(event.target.value as Part)} options={PART_OPTIONS[parts.shape]} />

            {(part === 'item' || part === 'row' || part === 'cell') && (
              <div className="mt-3">
                <div className="mb-1" style={{ color: palette.textMuted, fontSize: 12 }}>
                  {part === 'item' ? t('Item number (0 = first)') : t('Row number (0 = first)')}
                </div>
                <InputNumber<number> min={0} precision={0} className="w-full" value={index} onChange={(next) => setIndex(next)} aria-label={t('Index')} />
              </div>
            )}
            {(part === 'key' || part === 'cell') && (
              <div className="mt-3">
                <div className="mb-1" style={{ color: palette.textMuted, fontSize: 12 }}>
                  {part === 'cell' ? t('Column') : chosen.type === 'dictionary' ? t('Key') : t('Field')}
                  {parts.keys.length === 0 && ` ${t('(type its name)')}`}
                </div>
                <AutoComplete
                  className="w-full"
                  value={key}
                  onChange={setKey}
                  options={parts.keys.map((name) => ({ value: name }))}
                  filterOption={(input, option) => String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
                  status={key.trim() && !FIELD_NAME.test(key.trim()) ? 'error' : undefined}
                  placeholder={part === 'cell' ? t('Name') : t('e.g. Total')}
                  aria-label={part === 'cell' ? t('Column') : t('Key')}
                />
                {key.trim() && !FIELD_NAME.test(key.trim()) && (
                  <div className="mt-1" style={{ color: palette.danger, fontSize: 12 }}>
                    {t('Only letters, digits and _ can follow the dot (no spaces).')}
                  </div>
                )}
              </div>
            )}

            <div className="mt-4 flex items-center justify-between gap-3">
              <code className="min-w-0 truncate" style={{ ...MONOSPACE, color: '#b45309', fontSize: 13 }}>
                {reference ?? '…'}
              </code>
              <Button type="primary" disabled={!reference} onClick={() => reference && pick(chosen, reference)}>
                {t('Insert')}
              </Button>
            </div>
          </div>
        )}
      </div>
      <AddVariableModal
        open={creating}
        existing={variables}
        keepSelection
        initialName={newName || undefined}
        initialType={type}
        onAdded={(name) => pick({ name, source: 'set', ...(type ? { type } : {}) }, referenceTo(name))}
        onClose={() => setCreating(false)}
      />
    </Modal>
  );
}
