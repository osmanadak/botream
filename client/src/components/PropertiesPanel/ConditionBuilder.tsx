import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, AutoComplete, Button, Segmented, Select, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import {
  conditionValueError,
  formatConditionGroup,
  parseConditionGroup,
  referenceTo,
  UNARY_CONDITION_OPERATORS,
  type ConditionGroup,
  type ConditionItem,
  type ConditionJoin,
  type ConditionOperator,
  type ConditionRule,
  type DeclaredVariable,
} from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };

const OPERATOR_OPTIONS: { value: ConditionOperator; label: string }[] = [
  { value: '=', label: t('equals') },
  { value: '!=', label: t('does not equal') },
  { value: '>', label: t('greater than') },
  { value: '>=', label: t('greater than or equal to') },
  { value: '<', label: t('less than') },
  { value: '<=', label: t('less than or equal to') },
  { value: 'contains', label: t('contains') },
  { value: 'notcontains', label: t('does not contain') },
  { value: 'startswith', label: t('starts with') },
  { value: 'endswith', label: t('ends with') },
  { value: 'matches', label: t('matches (regex)') },
  { value: 'isempty', label: t('is empty') },
  { value: 'isnotempty', label: t('is not empty') },
  { value: 'istrue', label: t('is true') },
  { value: 'isfalse', label: t('is false') },
];

const JOIN_OPTIONS: { value: ConditionJoin; label: string }[] = [
  { value: 'and', label: t('All (and)') },
  { value: 'or', label: t('Any (or)') },
];

const newRule = (): ConditionRule => ({ kind: 'rule', left: '', operator: '=', right: '' });

interface ConditionBuilderProps {
  value: string | undefined;
  variables: readonly DeclaredVariable[];
  onChange: (value: string | undefined) => void;
  /** The expression as text, for "Edit as text" and for expressions the builder cannot show. */
  textEditor: ReactNode;
}

/**
 * A condition expression as conditions joined by and/or, in groups that can hold further groups,
 * instead of typing `$total$ > 100 and ($status$ = "New" or $status$ = "Open")`. Writes the same
 * text; text the builder cannot show stays text.
 */
export function ConditionBuilder({
  value,
  variables,
  onChange,
  textEditor,
}: ConditionBuilderProps) {
  const parsed = parseConditionGroup(value);
  // The groups being edited (a new condition has no value yet); null: as the param says.
  const [draft, setDraft] = useState<ConditionGroup | null>(null);
  const [asText, setAsText] = useState(false);
  const written = useRef<string | undefined>(undefined);

  // Changed elsewhere (text, code editor, undo): show what the param says.
  useEffect(() => {
    if (value !== written.current) setDraft(null);
  }, [value]);

  const unreadable = 'error' in parsed && draft === null;
  if (asText || unreadable) {
    return (
      <div className="flex flex-col gap-2">
        {textEditor}
        {unreadable && value?.trim() && (
          <Alert
            type="info"
            showIcon
            className="py-1"
            message={
              <span style={{ fontSize: 12 }}>
                {t('This condition can only be edited as text.')}
              </span>
            }
          />
        )}
        {!unreadable && (
          <Button
            size="small"
            type="link"
            className="self-start px-0"
            onClick={() => setAsText(false)}
          >
            {t('Edit as conditions')}
          </Button>
        )}
      </div>
    );
  }

  const root =
    draft ??
    ('group' in parsed
      ? parsed.group
      : { kind: 'group' as const, join: 'and' as const, items: [] });
  // An empty condition starts with one row to fill in.
  const shown = root.items.length === 0 ? { ...root, items: [newRule()] } : root;

  const update = (next: ConditionGroup) => {
    setDraft(next);
    const formatted = formatConditionGroup(next);
    written.current = formatted;
    onChange(formatted);
  };

  const options = variables.map((variable) => ({ value: referenceTo(variable.name) }));

  return (
    <div className="flex flex-col gap-2">
      <GroupEditor group={shown} options={options} onChange={update} />
      <Button size="small" type="link" className="self-end px-0" onClick={() => setAsText(true)}>
        {t('Edit as text')}
      </Button>
    </div>
  );
}

interface GroupEditorProps {
  group: ConditionGroup;
  options: { value: string }[];
  onChange: (group: ConditionGroup) => void;
  /** A group inside another can be removed. */
  onRemove?: () => void;
}

function GroupEditor({ group, options, onChange, onRemove }: GroupEditorProps) {
  const setItems = (items: ConditionItem[]) => onChange({ ...group, items });
  const change = (index: number, item: ConditionItem) =>
    setItems(group.items.map((other, i) => (i === index ? item : other)));
  const remove = (index: number) => setItems(group.items.filter((_, i) => i !== index));
  const joinLabel = group.join === 'and' ? t('and') : t('or');

  return (
    <div
      className="flex flex-col gap-2 rounded-lg px-2.5 py-2"
      style={{
        border: `1px solid ${palette.border}`,
        borderLeft: `3px solid ${group.join === 'and' ? palette.primary : palette.warning}`,
      }}
    >
      <div className="flex items-center gap-2">
        <Segmented<ConditionJoin>
          size="small"
          value={group.join}
          options={JOIN_OPTIONS}
          onChange={(join) => onChange({ ...group, join })}
          aria-label={t('How the conditions combine')}
        />
        <span className="flex-1" />
        {onRemove && (
          <Tooltip title={t('Remove group')}>
            <Button
              size="small"
              type="text"
              icon={<DeleteOutlined />}
              aria-label={t('Remove group')}
              onClick={onRemove}
            />
          </Tooltip>
        )}
      </div>
      {group.items.map((item, index) => (
        <div key={index} className="flex flex-col gap-2">
          {index > 0 && (
            <span
              style={{
                color: palette.textSubtle,
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: 0.5,
                textTransform: 'uppercase',
              }}
            >
              {joinLabel}
            </span>
          )}
          {item.kind === 'group' ? (
            <GroupEditor
              group={item}
              options={options}
              onChange={(next) => change(index, next)}
              onRemove={() => remove(index)}
            />
          ) : (
            <RuleEditor
              rule={item}
              options={options}
              onChange={(next) => change(index, next)}
              onRemove={() => remove(index)}
            />
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="small"
          icon={<PlusOutlined />}
          onClick={() => setItems([...group.items, newRule()])}
        >
          {t('Add condition')}
        </Button>
        <Tooltip title={t('Conditions in a group are checked together, like parentheses')}>
          <Button
            size="small"
            icon={<PlusOutlined />}
            onClick={() =>
              setItems([
                ...group.items,
                {
                  kind: 'group',
                  join: group.join === 'and' ? 'or' : 'and',
                  items: [newRule(), newRule()],
                },
              ])
            }
          >
            {t('Add group')}
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

interface RuleEditorProps {
  rule: ConditionRule;
  options: { value: string }[];
  onChange: (rule: ConditionRule) => void;
  onRemove: () => void;
}

function RuleEditor({ rule, options, onChange, onRemove }: RuleEditorProps) {
  const unary = UNARY_CONDITION_OPERATORS.includes(rule.operator);
  const filter = (input: string, option?: { value: string }) =>
    !input ||
    String(option?.value ?? '')
      .toLowerCase()
      .includes(input.toLowerCase());
  const valueInput = (side: 'left' | 'right', placeholder: string) => {
    const problem = conditionValueError(rule[side]);
    return (
      <Tooltip
        title={problem ? t('A condition value cannot contain a double quote (")') : undefined}
      >
        <AutoComplete
          size="small"
          value={rule[side]}
          options={options}
          placeholder={placeholder}
          status={problem ? 'error' : undefined}
          filterOption={filter}
          onChange={(next: string) => onChange({ ...rule, [side]: next })}
          style={{ ...MONOSPACE, flex: 1, minWidth: 0 }}
          aria-label={side === 'left' ? t('Value to test') : t('Value to compare with')}
        />
      </Tooltip>
    );
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        {valueInput('left', '$variable$')}
        <Tooltip title={t('Remove condition')}>
          <Button
            size="small"
            type="text"
            icon={<DeleteOutlined />}
            aria-label={t('Remove condition')}
            onClick={onRemove}
          />
        </Tooltip>
      </div>
      <div className="flex items-center gap-2">
        <Select<ConditionOperator>
          size="small"
          value={rule.operator}
          options={OPERATOR_OPTIONS}
          popupMatchSelectWidth={false}
          onChange={(operator) =>
            onChange({
              ...rule,
              operator,
              right: UNARY_CONDITION_OPERATORS.includes(operator) ? '' : rule.right,
            })
          }
          style={{ width: unary ? '100%' : 150 }}
          aria-label={t('Comparison')}
        />
        {!unary && valueInput('right', t('Value'))}
      </div>
    </div>
  );
}
