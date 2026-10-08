import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Tag, Tooltip } from 'antd';
import { DeleteOutlined, InfoCircleOutlined, PlusOutlined } from '@ant-design/icons';
import {
  elementObjectType,
  INDEX_PROPERTY,
  MATCH_OPERATOR_LABELS,
  MATCH_OPERATORS,
  operatorOf,
  parseElementProperties,
  propertyHint,
  propertyLabel,
  propertyTakesOperator,
  type CommandParams,
  type ElementKind,
  type ElementProperty,
  type MatchOperator,
} from '@task1/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { CaptureScreenshot } from './CaptureScreenshot';
import { locatorFor, locatorMatchesProperties, propertiesPatch, type ParamPatch } from './elementProperties';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };
const NAME_PATTERN = /^[A-Za-z_][\w-]*$/;
const COLUMNS = '20px minmax(76px, 30%) 104px 1fr 24px';
const OPERATOR_OPTIONS = MATCH_OPERATORS.map((op) => ({ value: op, label: t(MATCH_OPERATOR_LABELS[op]) }));

interface ElementPropertiesEditorProps {
  kind: ElementKind;
  params: CommandParams;
  onChange: (patch: ParamPatch) => void;
}

/**
 * Automation Anywhere-style "Object properties": the screenshot taken at capture with the element
 * marked, its object type, and every property read from the element with a checkbox and an
 * operator (Equals, Contains, Starts with…). The element is found by the checked properties — all
 * of them must match — and the selector above is rebuilt from them on every change.
 */
export function ElementPropertiesEditor({ kind, params, onChange }: ElementPropertiesEditorProps) {
  const properties = parseElementProperties(kind, params.properties);
  const [newName, setNewName] = useState('');
  const inSync = locatorMatchesProperties(kind, params);
  const nothingChecked = properties.length > 0 && !properties.some((property) => property.use);
  const onlyExclusions = properties.some((property) => property.use) && properties.every((property) => !property.use || operatorOf(property) === 'notequal');
  const objectType = elementObjectType(kind, properties);
  // Property labels, hints and object types come in English from @task1/shared.
  const label = (name: string) => t(propertyLabel(kind, name));

  const update = (next: ElementProperty[]) => onChange(propertiesPatch(kind, next));
  const change = (index: number, patch: Partial<ElementProperty>) =>
    update(properties.map((property, i) => (i === index ? { ...property, ...patch } : property)));

  const addProperty = () => {
    const name = newName.trim().toLowerCase();
    if (!NAME_PATTERN.test(name) || properties.some((property) => property.name === name)) return;
    update([...properties.filter((property) => property.name !== INDEX_PROPERTY), { name, value: '', use: true }, ...properties.filter((property) => property.name === INDEX_PROPERTY)]);
    setNewName('');
  };

  return (
    <div className="flex flex-col gap-2">
      <CaptureScreenshot imageId={params.image} />
      {objectType && (
        <div className="flex flex-wrap items-center gap-2" style={{ fontSize: 12, color: palette.textMuted }}>
          <span>{t('Object type')}</span>
          <Tag className="m-0">{t(objectType)}</Tag>
          <span>{t('Technology')}</span>
          <Tag className="m-0">{kind === 'web' ? 'HTML' : 'UI Automation'}</Tag>
        </div>
      )}

      {properties.length === 0 ? (
        <div style={{ color: palette.textSubtle, fontSize: 12 }}>
          {t('Capture the element to list its properties. Older captures only have the selector above.')}
        </div>
      ) : (
        <>
          {!inSync && (
            <Alert
              type="info"
              showIcon
              className="py-1"
              message={<span style={{ fontSize: 12 }}>{t('The selector was edited by hand, so these properties are not used.')}</span>}
              action={
                <Button size="small" onClick={() => onChange(locatorFor(kind, properties) ?? {})}>
                  {t('Use properties')}
                </Button>
              }
            />
          )}
          <div className="overflow-hidden rounded-lg" style={{ border: `1px solid ${palette.border}` }}>
            <div
              className="grid items-center gap-2 px-2 py-1.5"
              style={{ gridTemplateColumns: COLUMNS, background: '#f9fafb', color: palette.textMuted, fontSize: 11, fontWeight: 600 }}
            >
              <Tooltip title={t('Check / uncheck all')}>
                <Checkbox
                  checked={properties.every((property) => property.use || property.name === INDEX_PROPERTY)}
                  indeterminate={properties.some((property) => property.use) && !properties.every((property) => property.use || property.name === INDEX_PROPERTY)}
                  onChange={(event) => update(properties.map((property) => ({ ...property, use: property.name === INDEX_PROPERTY ? property.use : event.target.checked })))}
                  aria-label={t('Check all properties')}
                />
              </Tooltip>
              <span>{t('PROPERTY')}</span>
              <span>{t('OPERATOR')}</span>
              <span>{t('VALUE')}</span>
              <span />
            </div>
            {properties.map((property, index) => {
              const englishHint = propertyHint(kind, property.name);
              const hint = englishHint && t(englishHint);
              return (
                <div
                  key={property.name}
                  className="grid items-center gap-2 px-2 py-1"
                  style={{
                    gridTemplateColumns: COLUMNS,
                    borderTop: `1px solid ${palette.border}`,
                    background: property.use ? palette.primarySoft : undefined,
                  }}
                >
                  <Checkbox checked={property.use} onChange={(event) => change(index, { use: event.target.checked })} aria-label={t('Use {property}', { property: label(property.name) })} />
                  <span className="flex min-w-0 items-center gap-1 truncate" style={{ fontSize: 12, color: palette.textStrong }} title={property.name}>
                    {label(property.name)}
                    {hint && (
                      <Tooltip title={hint}>
                        <InfoCircleOutlined style={{ color: palette.textSubtle, fontSize: 11 }} />
                      </Tooltip>
                    )}
                  </span>
                  {propertyTakesOperator(kind, property.name) ? (
                    <Select<MatchOperator>
                      size="small"
                      value={operatorOf(property)}
                      options={OPERATOR_OPTIONS}
                      popupMatchSelectWidth={false}
                      onChange={(op) => change(index, { op })}
                      aria-label={t('Operator of {property}', { property: label(property.name) })}
                    />
                  ) : (
                    <span style={{ fontSize: 12, color: palette.textSubtle, paddingLeft: 8 }}>{t(MATCH_OPERATOR_LABELS.equals)}</span>
                  )}
                  {property.name === INDEX_PROPERTY ? (
                    <Input
                      size="small"
                      type="number"
                      min={1}
                      value={property.value}
                      onChange={(event) => change(index, { value: event.target.value })}
                      style={MONOSPACE}
                      aria-label={t('Index')}
                    />
                  ) : (
                    <Input
                      size="small"
                      value={property.value}
                      title={property.value}
                      onChange={(event) => change(index, { value: event.target.value })}
                      style={MONOSPACE}
                      aria-label={t('Value of {property}', { property: label(property.name) })}
                    />
                  )}
                  {property.name === INDEX_PROPERTY ? (
                    <span />
                  ) : (
                    <Tooltip title={t('Remove property')}>
                      <Button
                        size="small"
                        type="text"
                        icon={<DeleteOutlined />}
                        aria-label={t('Remove {property}', { property: label(property.name) })}
                        onClick={() => update(properties.filter((_, i) => i !== index))}
                      />
                    </Tooltip>
                  )}
                </div>
              );
            })}
            {kind === 'web' && (
              <div className="flex items-center gap-2 px-2 py-1.5" style={{ borderTop: `1px solid ${palette.border}` }}>
                <Input
                  size="small"
                  placeholder={t('Another attribute, e.g. data-id')}
                  value={newName}
                  status={newName && !NAME_PATTERN.test(newName.trim()) ? 'error' : undefined}
                  onChange={(event) => setNewName(event.target.value)}
                  onPressEnter={addProperty}
                  style={MONOSPACE}
                />
                <Button size="small" icon={<PlusOutlined />} onClick={addProperty} disabled={!NAME_PATTERN.test(newName.trim())}>
                  {t('Add')}
                </Button>
              </div>
            )}
          </div>
          <div style={{ color: nothingChecked || onlyExclusions ? palette.danger : palette.textSubtle, fontSize: 12 }}>
            {nothingChecked
              ? t('Check at least one property: the element is found by the checked ones.')
              : onlyExclusions
                ? t('Every checked property says what the element is not: check one it must have too.')
                : t('The element must match every checked property, compared by its operator. A * typed in a value makes it a wildcard, e.g. Invoice* or *total*. $variables$ work in values.')}
          </div>
        </>
      )}
    </div>
  );
}
