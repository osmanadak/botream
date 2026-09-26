import { useMemo, useState, type ReactNode } from 'react';
import { Button, Collapse, Empty, Form, Input, Select, Tooltip } from 'antd';
import { CopyOutlined, DeleteOutlined, InfoCircleOutlined, PlusOutlined } from '@ant-design/icons';
import {
  CLAUSE_DEFINITIONS,
  collectVariables,
  COMMAND_DEFINITIONS,
  findNode,
  getCommandParams,
  validateCommands,
  type Command,
  type CommandClause,
  type CommandParams, humanizeIdentifier,
  type DeclaredVariable,
  type DslDiagnostic,
  type ParamDefinition,
} from '@task1/shared';
import { CommandIconTile, commandLabel } from '@/components/Editor/commandVisuals';
import { editorActions } from '@/components/Editor/editorActions';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { ParamField, paramLabel } from './ParamField';

interface FieldListProps {
  definitions: readonly ParamDefinition[];
  params: CommandParams;
  errors: Map<string, string>;
  variables: readonly DeclaredVariable[];
  onChange: (name: string, value: string | undefined) => void;
}

function FieldList({ definitions, params, errors, variables, onChange }: FieldListProps) {
  return (
    <>
      {definitions.map((definition) => (
        <Form.Item
          key={definition.name}
          label={
            <span className="inline-flex items-center gap-1.5">
              {paramLabel(definition.name)}
              {definition.description && (
                <Tooltip title={definition.description}>
                  <InfoCircleOutlined style={{ color: palette.textSubtle, fontSize: 12 }} />
                </Tooltip>
              )}
            </span>
          }
          required={definition.required}
          validateStatus={errors.has(definition.name) ? 'error' : undefined}
          help={errors.get(definition.name)}
          className="mb-4"
        >
          <ParamField
            definition={definition}
            value={params[definition.name]}
            variables={variables}
            onChange={(value) => onChange(definition.name, value)}
          />
        </Form.Item>
      ))}
    </>
  );
}

/** Editor for `runtask` input/output mappings (params not declared in the definition). */
function ExtraParams({ params, known, onChange }: { params: CommandParams; known: Set<string>; onChange: (params: CommandParams) => void }) {
  const [draftName, setDraftName] = useState('');
  const extras = Object.entries(params).filter(([name]) => !known.has(name));

  return (
    <div className="mb-4">
      <div style={{ fontWeight: 500, marginBottom: 8, color: palette.text }}>Mappings</div>
      <div style={{ color: palette.textSubtle, fontSize: 12, marginBottom: 8 }}>
        Inputs: <code>inputName</code> → value. Outputs: <code>outputNameTo</code> → local variable.
      </div>
      {extras.map(([name, value]) => (
        <div key={name} className="mb-2 flex gap-2">
          <Input value={name} disabled className="w-2/5" />
          <Input value={value} onChange={(event) => onChange({ ...params, [name]: event.target.value })} />
          <Button
            type="text"
            icon={<DeleteOutlined />}
            aria-label={`Remove ${name}`}
            onClick={() => onChange(Object.fromEntries(Object.entries(params).filter(([key]) => key !== name)))}
          />
        </div>
      ))}
      <Input.Search
        value={draftName}
        placeholder="New mapping name"
        enterButton={<PlusOutlined />}
        onChange={(event) => setDraftName(event.target.value)}
        onSearch={(name) => {
          const trimmed = name.trim();
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed) || trimmed in params) return;
          onChange({ ...params, [trimmed]: '' });
          setDraftName('');
        }}
      />
    </div>
  );
}

function PanelHeader({ title, description, icon }: { title: string; description?: string; icon?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-5 pt-5 pb-4" style={{ borderBottom: `1px solid ${palette.border}` }}>
      {icon}
      <div className="min-w-0">
        <div style={{ fontWeight: 650, color: palette.textStrong, fontSize: 15 }}>{title}</div>
        {description && <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 2 }}>{description}</div>}
      </div>
    </div>
  );
}

interface NodePropertiesProps {
  diagnostics: DslDiagnostic[];
  variables: readonly DeclaredVariable[];
}

function CommandProperties({ command, diagnostics, variables }: NodePropertiesProps & { command: Command }) {
  const definition = COMMAND_DEFINITIONS[command.type];
  const { discriminator } = definition;
  const discriminatorValue = discriminator ? command.params[discriminator.param] : undefined;
  const params = getCommandParams(command.type, discriminatorValue);
  const required = params.filter((param) => param.required);
  const optional = params.filter((param) => !param.required);

  // Unfilled required fields are shown as "to complete" (the * marker), not as red errors.
  const errors = new Map<string, string>();
  const general: string[] = [];
  const toComplete: string[] = [];
  let missingCount = 0;
  for (const diagnostic of diagnostics) {
    if (diagnostic.code === 'missing-param') {
      missingCount++;
      if (!diagnostic.param) toComplete.push(diagnostic.message);
    } else if (diagnostic.param && !errors.has(diagnostic.param)) {
      errors.set(diagnostic.param, diagnostic.message.replace(/^--\w+: /, ''));
    } else if (!diagnostic.param) {
      general.push(diagnostic.message);
    }
  }

  const setParam = (name: string, value: string | undefined) => {
    const next = { ...command.params };
    if (value === undefined) delete next[name];
    else next[name] = value;
    editorActions.setParams(command.id, next);
  };

  const changeVariant = (value: string | undefined) => {
    // Keep only params that still apply to the new variant.
    const allowed = new Set(getCommandParams(command.type, value).map((param) => param.name));
    const next: CommandParams = {};
    if (discriminator && value !== undefined) next[discriminator.param] = value;
    for (const [name, paramValue] of Object.entries(command.params)) {
      if (allowed.has(name) || definition.allowsExtraParams) next[name] = paramValue;
    }
    editorActions.setParams(command.id, next);
  };

  const variantNames = discriminator ? Object.keys(discriminator.variants) : [];
  const variantDescription = discriminatorValue ? discriminator?.variants[discriminatorValue]?.description : undefined;

  return (
    <>
      <PanelHeader
        title={commandLabel(command.type)}
        description={definition.description}
        icon={<CommandIconTile type={command.type} size={34} />}
      />
      <Form layout="vertical" className="px-5 pt-4" requiredMark>
        {missingCount > 0 && (
          <div className="mb-4 rounded-lg px-3 py-2" style={{ background: '#fffaeb', color: '#b54708', fontSize: 13 }}>
            {toComplete.length > 0 ? toComplete.join(' ') : 'Fill in the required fields (*) to complete this block.'}
          </div>
        )}
        {general.map((message) => (
          <div key={message} className="mb-3 rounded-lg px-3 py-2" style={{ background: '#fef3f2', color: palette.danger, fontSize: 13 }}>
            {message}
          </div>
        ))}
        {discriminator && (
          <Form.Item
            label={paramLabel(discriminator.param)}
            required={discriminator.required}
            validateStatus={errors.has(discriminator.param) ? 'error' : undefined}
            help={errors.get(discriminator.param) ?? variantDescription}
            className="mb-4"
          >
            <Select
              showSearch
              value={discriminatorValue}
              allowClear={!discriminator.required}
              placeholder={discriminator.required ? 'Select…' : 'Keep existing type'}
              options={variantNames.map((name) => ({ value: name, label: humanizeIdentifier(name) }))}
              onChange={(value: string | undefined) => changeVariant(value)}
            />
          </Form.Item>
        )}
        <FieldList definitions={required} params={command.params} errors={errors} variables={variables} onChange={setParam} />
        {definition.allowsExtraParams && (
          <ExtraParams
            params={command.params}
            known={new Set(params.map((param) => param.name))}
            onChange={(next) => editorActions.setParams(command.id, next)}
          />
        )}
        {optional.length > 0 && (
          <Collapse
            ghost
            size="small"
            className="-mx-4 mb-2"
            defaultActiveKey={optional.some((param) => command.params[param.name] !== undefined || errors.has(param.name)) ? ['optional'] : []}
            items={[
              {
                key: 'optional',
                label: <span style={{ fontWeight: 500, color: palette.textMuted }}>Optional settings ({optional.length})</span>,
                children: (
                  <FieldList definitions={optional} params={command.params} errors={errors} variables={variables} onChange={setParam} />
                ),
              },
            ]}
          />
        )}
      </Form>
      <div className="flex gap-2 px-5 pb-6">
        <Button icon={<CopyOutlined />} onClick={() => editorActions.duplicate(command.id)}>
          Duplicate
        </Button>
        <Button danger icon={<DeleteOutlined />} onClick={() => editorActions.remove(command.id)}>
          Delete
        </Button>
      </div>
    </>
  );
}

function ClauseProperties({ clause, diagnostics, variables }: NodePropertiesProps & { clause: CommandClause }) {
  const definition = CLAUSE_DEFINITIONS[clause.type];
  const errors = new Map(diagnostics.filter((d) => d.param).map((d) => [d.param!, d.message.replace(/^--\w+: /, '')]));
  const description =
    clause.type === 'catch'
      ? 'Runs when a command inside the try section fails. $error holds Message, CommandLine, CommandType and Timestamp.'
      : clause.type === 'else'
        ? 'Runs when no previous condition matched.'
        : 'Checked when the previous conditions did not match.';

  return (
    <>
      <PanelHeader title={commandLabel(clause.type)} description={description} />
      {definition.params.length > 0 && (
        <Form layout="vertical" className="px-5 pt-4" requiredMark>
          <FieldList
            definitions={definition.params}
            params={clause.params}
            errors={errors}
            variables={variables}
            onChange={(name, value) => {
              const next = { ...clause.params };
              if (value === undefined) delete next[name];
              else next[name] = value;
              editorActions.setParams(clause.id, next);
            }}
          />
        </Form>
      )}
      {!definition.required && (
        <div className="px-5 pt-2 pb-6">
          <Button danger icon={<DeleteOutlined />} onClick={() => editorActions.remove(clause.id)}>
            Remove {commandLabel(clause.type).toLowerCase()}
          </Button>
        </div>
      )}
    </>
  );
}

export function PropertiesPanel() {
  const commands = useEditorStore((state) => state.commands);
  const selectedId = useEditorStore((state) => state.selectedId);

  const found = useMemo(() => (selectedId ? findNode(commands, selectedId) : null), [commands, selectedId]);
  const variables = useMemo(() => collectVariables(commands), [commands]);
  const diagnostics = useMemo(
    () => (selectedId ? validateCommands(commands).filter((diagnostic) => diagnostic.commandId === selectedId) : []),
    [commands, selectedId],
  );

  if (!found) {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<span style={{ color: palette.textMuted }}>Select a block to edit its properties</span>}
        />
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto" key={found.node.id}>
      {found.isClause ? (
        <ClauseProperties clause={found.node as CommandClause} diagnostics={diagnostics} variables={variables} />
      ) : (
        <CommandProperties command={found.node as Command} diagnostics={diagnostics} variables={variables} />
      )}
    </div>
  );
}
