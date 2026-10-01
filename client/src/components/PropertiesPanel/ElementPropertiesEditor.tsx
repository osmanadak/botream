import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Tooltip } from 'antd';
import { DeleteOutlined, InfoCircleOutlined, PlusOutlined } from '@ant-design/icons';
import {
  INDEX_PROPERTY,
  parseElementProperties,
  propertyHint,
  propertyLabel,
  type CommandParams,
  type ElementKind,
  type ElementProperty,
} from '@task1/shared';
import { palette } from '@/theme/themeConfig';
import { CaptureScreenshot } from './CaptureScreenshot';
import { locatorFor, locatorMatchesProperties, propertiesPatch, type ParamPatch } from './elementProperties';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 };
const NAME_PATTERN = /^[A-Za-z_][\w-]*$/;

interface ElementPropertiesEditorProps {
  kind: ElementKind;
  params: CommandParams;
  onChange: (patch: ParamPatch) => void;
}

/**
 * Automation Anywhere-style "Object properties": the screenshot taken at capture with the element
 * marked, and every property read from the element with a checkbox. The element is found by the
 * checked properties — all of them must match (`*` in a value is a wildcard) — and the selector
 * above is rebuilt from them on every change.
 */
export function ElementPropertiesEditor({ kind, params, onChange }: ElementPropertiesEditorProps) {
  const properties = parseElementProperties(kind, params.properties);
  const [newName, setNewName] = useState('');
  const inSync = locatorMatchesProperties(kind, params);
  const nothingChecked = properties.length > 0 && !properties.some((property) => property.use);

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

      {properties.length === 0 ? (
        <div style={{ color: palette.textSubtle, fontSize: 12 }}>
          Capture the element to list its properties. Older captures only have the selector above.
        </div>
      ) : (
        <>
          {!inSync && (
            <Alert
              type="info"
              showIcon
              className="py-1"
              message={<span style={{ fontSize: 12 }}>The selector was edited by hand, so these properties are not used.</span>}
              action={
                <Button size="small" onClick={() => onChange(locatorFor(kind, properties) ?? {})}>
                  Use properties
                </Button>
              }
            />
          )}
          <div className="overflow-hidden rounded-lg" style={{ border: `1px solid ${palette.border}` }}>
            <div
              className="grid items-center gap-2 px-2 py-1.5"
              style={{ gridTemplateColumns: '20px minmax(84px, 38%) 1fr 24px', background: '#f9fafb', color: palette.textMuted, fontSize: 11, fontWeight: 600 }}
            >
              <Tooltip title="Check / uncheck all">
                <Checkbox
                  checked={properties.every((property) => property.use || property.name === INDEX_PROPERTY)}
                  indeterminate={properties.some((property) => property.use) && !properties.every((property) => property.use || property.name === INDEX_PROPERTY)}
                  onChange={(event) => update(properties.map((property) => ({ ...property, use: property.name === INDEX_PROPERTY ? property.use : event.target.checked })))}
                  aria-label="Check all properties"
                />
              </Tooltip>
              <span>PROPERTY</span>
              <span>VALUE</span>
              <span />
            </div>
            {properties.map((property, index) => {
              const hint = propertyHint(kind, property.name);
              return (
                <div
                  key={property.name}
                  className="grid items-center gap-2 px-2 py-1"
                  style={{
                    gridTemplateColumns: '20px minmax(84px, 38%) 1fr 24px',
                    borderTop: `1px solid ${palette.border}`,
                    background: property.use ? palette.primarySoft : undefined,
                  }}
                >
                  <Checkbox checked={property.use} onChange={(event) => change(index, { use: event.target.checked })} aria-label={`Use ${propertyLabel(kind, property.name)}`} />
                  <span className="flex min-w-0 items-center gap-1 truncate" style={{ fontSize: 12, color: palette.textStrong }} title={property.name}>
                    {propertyLabel(kind, property.name)}
                    {hint && (
                      <Tooltip title={hint}>
                        <InfoCircleOutlined style={{ color: palette.textSubtle, fontSize: 11 }} />
                      </Tooltip>
                    )}
                  </span>
                  {property.name === INDEX_PROPERTY ? (
                    <Input
                      size="small"
                      type="number"
                      min={1}
                      value={property.value}
                      onChange={(event) => change(index, { value: event.target.value })}
                      style={MONOSPACE}
                      aria-label="Index"
                    />
                  ) : (
                    <Input
                      size="small"
                      value={property.value}
                      title={property.value}
                      onChange={(event) => change(index, { value: event.target.value })}
                      style={MONOSPACE}
                      aria-label={`Value of ${propertyLabel(kind, property.name)}`}
                    />
                  )}
                  {property.name === INDEX_PROPERTY ? (
                    <span />
                  ) : (
                    <Tooltip title="Remove property">
                      <Button
                        size="small"
                        type="text"
                        icon={<DeleteOutlined />}
                        aria-label={`Remove ${propertyLabel(kind, property.name)}`}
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
                  placeholder="Another attribute, e.g. data-id"
                  value={newName}
                  status={newName && !NAME_PATTERN.test(newName.trim()) ? 'error' : undefined}
                  onChange={(event) => setNewName(event.target.value)}
                  onPressEnter={addProperty}
                  style={MONOSPACE}
                />
                <Button size="small" icon={<PlusOutlined />} onClick={addProperty} disabled={!NAME_PATTERN.test(newName.trim())}>
                  Add
                </Button>
              </div>
            )}
          </div>
          <div style={{ color: nothingChecked ? palette.danger : palette.textSubtle, fontSize: 12 }}>
            {nothingChecked
              ? 'Check at least one property: the element is found by the checked ones.'
              : 'The element must match every checked property. Use * as a wildcard, e.g. Invoice* or *total*. $variables$ work too.'}
          </div>
        </>
      )}
    </div>
  );
}
