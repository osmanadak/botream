import { useState } from 'react';
import { Alert, Button, Checkbox, Input, InputNumber, Tag, Tooltip } from 'antd';
import { DeleteOutlined, InfoCircleOutlined, PlusOutlined } from '@ant-design/icons';
import {
  elementObjectType,
  INDEX_PROPERTY,
  MATCH_OPERATOR_LABELS,
  operatorOf,
  parseElementProperties,
  propertyHint,
  propertyLabel,
  type CommandParams,
  type ElementProperty,
} from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { CaptureScreenshot } from './CaptureScreenshot';
import { technologyLabel, technologyOf } from './captureTechnology';
import { elementKindOf, locatorFor, locatorMatchesProperties, propertiesPatch, type ParamPatch, type PropertiesKind } from './elementProperties';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };
const NAME_PATTERN = /^[A-Za-z_][\w-]*$/;

interface ElementPropertiesEditorProps {
  kind: PropertiesKind;
  params: CommandParams;
  onChange: (patch: ParamPatch) => void;
}

/**
 * Automation Anywhere-style "Object properties": the screenshot taken at capture with the element
 * marked, its object type, and every property read from the element with a checkbox. The element
 * is found by the checked properties — each must equal its value (a * makes a wildcard) — and the
 * selector above is rebuilt from them on every change.
 */
export function ElementPropertiesEditor({ kind, params, onChange }: ElementPropertiesEditorProps) {
  const elementKind = elementKindOf(kind);
  const properties = parseElementProperties(elementKind, params.properties);
  const [newName, setNewName] = useState('');
  const inSync = locatorMatchesProperties(kind, params);
  const nothingChecked = properties.length > 0 && !properties.some((property) => property.use);
  const onlyExclusions = properties.some((property) => property.use) && properties.every((property) => !property.use || operatorOf(property) === 'notequal');
  const objectType = elementObjectType(elementKind, properties);
  // Property labels, hints and object types come in English from @botream/shared.
  const label = (name: string) => t(propertyLabel(elementKind, name));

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
          <Tag className="m-0">{kind === 'web' ? 'HTML' : kind === 'browserui' ? 'UI Automation' : technologyLabel(technologyOf(params.technology))}</Tag>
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
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5" style={{ background: '#f9fafb', color: palette.textMuted, fontSize: 12 }}>
              <Checkbox
                checked={properties.every((property) => property.use || property.name === INDEX_PROPERTY)}
                indeterminate={properties.some((property) => property.use) && !properties.every((property) => property.use || property.name === INDEX_PROPERTY)}
                onChange={(event) => update(properties.map((property) => ({ ...property, use: property.name === INDEX_PROPERTY ? property.use : event.target.checked })))}
                aria-label={t('Check all properties')}
                style={{ fontSize: 12, color: palette.textMuted }}
              >
                {t('Check all')}
              </Checkbox>
              <span>{t('{checked} of {total} checked', { checked: properties.filter((property) => property.use).length, total: properties.length })}</span>
            </div>
            {properties.map((property, index) => {
              const englishHint = propertyHint(elementKind, property.name);
              const hint = englishHint && t(englishHint);
              const name = label(property.name);
              return (
                // Two lines: what is compared and how, then the value at the panel's full width.
                <div
                  key={property.name}
                  className="flex flex-col gap-1 px-2.5 py-2"
                  style={{ borderTop: `1px solid ${palette.border}`, background: property.use ? palette.primarySoft : undefined }}
                >
                  <div className="flex items-center gap-2">
                    <Checkbox checked={property.use} onChange={(event) => change(index, { use: event.target.checked })} aria-label={t('Use {property}', { property: name })} />
                    <span
                      className="flex min-w-0 flex-1 items-center gap-1 truncate"
                      style={{ fontSize: 12, fontWeight: 600, color: property.use ? palette.textStrong : palette.textMuted }}
                      title={property.name}
                    >
                      {name}
                      {hint && (
                        <Tooltip title={hint}>
                          <InfoCircleOutlined style={{ color: palette.textSubtle, fontSize: 11, fontWeight: 400 }} />
                        </Tooltip>
                      )}
                    </span>
                    {/* Values are compared as equal (a * makes a wildcard); older captures may still carry another operator, which can be dropped. */}
                    {operatorOf(property) !== 'equals' && operatorOf(property) !== 'wildcard' && (
                      <Tooltip title={t('Compare as equal instead')}>
                        <Tag
                          closable
                          className="m-0"
                          color="blue"
                          onClose={(event) => {
                            event.preventDefault();
                            change(index, { op: undefined });
                          }}
                        >
                          {t(MATCH_OPERATOR_LABELS[operatorOf(property)])}
                        </Tag>
                      </Tooltip>
                    )}
                    {property.name === INDEX_PROPERTY ? (
                      <span style={{ width: 24 }} />
                    ) : (
                      <Tooltip title={t('Remove property')}>
                        <Button
                          size="small"
                          type="text"
                          icon={<DeleteOutlined />}
                          aria-label={t('Remove {property}', { property: name })}
                          onClick={() => update(properties.filter((_, i) => i !== index))}
                        />
                      </Tooltip>
                    )}
                  </div>
                  <div style={{ paddingLeft: 24 }}>
                    {property.name === INDEX_PROPERTY ? (
                      <InputNumber<string>
                        size="small"
                        stringMode
                        min="1"
                        precision={0}
                        value={property.value}
                        onChange={(next) => change(index, { value: next ?? '' })}
                        style={{ ...MONOSPACE, width: 120 }}
                        aria-label={t('Index')}
                      />
                    ) : (
                      // Long values (DOM XPath, texts) wrap instead of hiding behind the field's edge.
                      <Input.TextArea
                        size="small"
                        autoSize={{ minRows: 1, maxRows: 4 }}
                        value={property.value}
                        placeholder={t('Value')}
                        onChange={(event) => change(index, { value: event.target.value.replace(/\r?\n/g, ' ') })}
                        style={{ ...MONOSPACE, wordBreak: 'break-all', opacity: property.use ? 1 : 0.7 }}
                        aria-label={t('Value of {property}', { property: name })}
                      />
                    )}
                  </div>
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
                : t('The element must match every checked property. A * typed in a value makes it a wildcard, e.g. Invoice* or *total*. $variables$ work in values.')}
          </div>
        </>
      )}
    </div>
  );
}
