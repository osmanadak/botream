import { useMemo, useState, type ReactNode } from 'react';
import { App, Button, Collapse, Empty, Form, Input, Select, Tooltip } from 'antd';
import { BlockOutlined, CopyOutlined, DeleteOutlined, InfoCircleOutlined, PlusOutlined, ScissorOutlined } from '@ant-design/icons';
import {
  CLAUSE_DEFINITIONS,
  collectVariables,
  COMMAND_DEFINITIONS,
  findNode,
  getSpecParams,
  summarizeCommand,
  topLevelSelection,
  validateCommands,
  type Command,
  type CommandClause,
  humanizeIdentifier,
  type CommandParams,
  type DeclaredVariable,
  type DslDiagnostic,
  type ParamDefinition,
  type ParamSpec,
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

/** Type/action selector + generated fields for any command or clause spec. */
function ParamsForm({ node, spec, diagnostics, variables }: NodePropertiesProps & { node: Command | CommandClause; spec: ParamSpec }) {
  const { discriminator } = spec;
  const discriminatorValue = discriminator ? node.params[discriminator.param] : undefined;
  const params = getSpecParams(spec, discriminatorValue);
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
    const next = { ...node.params };
    if (value === undefined) delete next[name];
    else next[name] = value;
    editorActions.setParams(node.id, next);
  };

  const changeVariant = (value: string | undefined) => {
    // Keep only params that still apply to the new variant.
    const allowed = new Set(getSpecParams(spec, value).map((param) => param.name));
    const next: CommandParams = {};
    if (discriminator && value !== undefined) next[discriminator.param] = value;
    for (const [name, paramValue] of Object.entries(node.params)) {
      if (name !== discriminator?.param && (allowed.has(name) || spec.allowsExtraParams)) next[name] = paramValue;
    }
    editorActions.setParams(node.id, next);
  };

  if (!discriminator && params.length === 0 && !spec.allowsExtraParams) return null;

  const variantNames = discriminator ? Object.keys(discriminator.variants) : [];
  const variantDescription = discriminatorValue ? discriminator?.variants[discriminatorValue]?.description : undefined;

  return (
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
            placeholder={discriminator.required ? 'Select…' : (discriminator.omittedLabel ?? 'Default')}
            options={variantNames.map((name) => ({ value: name, label: humanizeIdentifier(name) }))}
            onChange={(value: string | undefined) => changeVariant(value)}
          />
        </Form.Item>
      )}
      <FieldList definitions={required} params={node.params} errors={errors} variables={variables} onChange={setParam} />
      {spec.allowsExtraParams && (
        <ExtraParams
          params={node.params}
          known={new Set(params.map((param) => param.name))}
          onChange={(next) => editorActions.setParams(node.id, next)}
        />
      )}
      {/* With no required fields there is nothing to hide the optional ones behind (e.g. catch). */}
      {optional.length > 0 && required.length === 0 && !discriminator && (
        <FieldList definitions={optional} params={node.params} errors={errors} variables={variables} onChange={setParam} />
      )}
      {optional.length > 0 && (required.length > 0 || discriminator) && (
        <Collapse
          ghost
          size="small"
          className="-mx-4 mb-2"
          defaultActiveKey={optional.some((param) => node.params[param.name] !== undefined || errors.has(param.name)) ? ['optional'] : []}
          items={[
            {
              key: 'optional',
              label: <span style={{ fontWeight: 500, color: palette.textMuted }}>Optional settings ({optional.length})</span>,
              children: <FieldList definitions={optional} params={node.params} errors={errors} variables={variables} onChange={setParam} />,
            },
          ]}
        />
      )}
    </Form>
  );
}

function CommandProperties({ command, diagnostics, variables }: NodePropertiesProps & { command: Command }) {
  const definition = COMMAND_DEFINITIONS[command.type];
  return (
    <>
      <PanelHeader
        title={commandLabel(command.type)}
        description={definition.description}
        icon={<CommandIconTile type={command.type} size={34} />}
      />
      <ParamsForm node={command} spec={definition} diagnostics={diagnostics} variables={variables} />
      <div className="flex gap-2 px-5 pt-2 pb-6">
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

const CLAUSE_DESCRIPTIONS: Record<CommandClause['type'], string> = {
  catch: 'Runs when a command inside the try section fails. $error holds Message, CommandLine, CommandType and Timestamp.',
  else: 'Runs when no previous condition matched.',
  elseif: 'Checked when the previous conditions did not match.',
};

function ClauseProperties({ clause, diagnostics, variables }: NodePropertiesProps & { clause: CommandClause }) {
  const definition = CLAUSE_DEFINITIONS[clause.type];
  return (
    <>
      <PanelHeader title={commandLabel(clause.type)} description={CLAUSE_DESCRIPTIONS[clause.type]} />
      <ParamsForm node={clause} spec={definition} diagnostics={diagnostics} variables={variables} />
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

/** Shown when several blocks are selected: what is selected and the bulk actions. */
function MultiSelectionPanel({ commands, selectedIds }: { commands: Command[]; selectedIds: string[] }) {
  const { message } = App.useApp();
  const blocks = topLevelSelection(commands, selectedIds);
  const copy = async (cut: boolean) => {
    const text = editorActions.selectionText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    if (cut) editorActions.removeSelection();
    message.success(`${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'} ${cut ? 'cut' : 'copied'}`);
  };

  return (
    <>
      <PanelHeader title={`${blocks.length} blocks selected`} description="Nested blocks move and copy together with their parent." />
      <ul className="m-0 max-h-72 list-none overflow-auto px-5 pt-4">
        {blocks.map((block) => (
          <li key={block.id} className="mb-2 flex min-w-0 items-center gap-2.5">
            <CommandIconTile type={block.type} size={22} />
            <span style={{ fontWeight: 600, fontSize: 13, color: palette.textStrong }}>{commandLabel(block.type)}</span>
            <span className="truncate" style={{ color: palette.textMuted, fontSize: 13 }}>
              {summarizeCommand(block)}
            </span>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-2 px-5 pt-3">
        <Button icon={<CopyOutlined />} onClick={() => void copy(false)}>
          Copy
        </Button>
        <Button icon={<ScissorOutlined />} onClick={() => void copy(true)}>
          Cut
        </Button>
        <Button icon={<BlockOutlined />} onClick={editorActions.duplicateSelection}>
          Duplicate
        </Button>
        <Button danger icon={<DeleteOutlined />} onClick={editorActions.removeSelection}>
          Delete
        </Button>
      </div>
      <div className="px-5 pt-4 pb-6" style={{ color: palette.textSubtle, fontSize: 12, lineHeight: 1.7 }}>
        Ctrl+click to add or remove · Shift+click to select a range · Ctrl+A to select all
        <br />
        Ctrl+C / Ctrl+X / Ctrl+V · Del · Ctrl+D · drag to move together
      </div>
    </>
  );
}

export function PropertiesPanel() {
  const commands = useEditorStore((state) => state.commands);
  const selectedId = useEditorStore((state) => state.selectedId);
  const selectedIds = useEditorStore((state) => state.selectedIds);

  const found = useMemo(() => (selectedId ? findNode(commands, selectedId) : null), [commands, selectedId]);
  const variables = useMemo(() => collectVariables(commands), [commands]);
  const diagnostics = useMemo(
    () => (selectedId ? validateCommands(commands).filter((diagnostic) => diagnostic.commandId === selectedId) : []),
    [commands, selectedId],
  );

  if (selectedIds.length > 1) {
    return (
      <div className="h-full overflow-auto">
        <MultiSelectionPanel commands={commands} selectedIds={selectedIds} />
      </div>
    );
  }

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
