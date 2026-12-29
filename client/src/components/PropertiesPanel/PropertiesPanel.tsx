import { useMemo, useState, type ReactNode } from 'react';
import { App, Button, Collapse, Empty, Form, Modal, Select, Tooltip } from 'antd';
import { BlockOutlined, CopyOutlined, DeleteOutlined, EyeInvisibleOutlined, EyeOutlined, InfoCircleOutlined, PlusOutlined, QuestionCircleOutlined, ScissorOutlined } from '@ant-design/icons';
import {
  acceptsErrorOption,
  acceptsFormula,
  isFormula,
  canRemoveClause,
  CLAUSE_DEFINITIONS,
  COMMAND_DEFINITIONS,
  ERROR_TO_PARAM,
  findNode,
  ON_ERROR_PARAM,
  getSpecParams,
  summarizeCommand,
  topLevelSelection,
  validateCommands,
  variableParts,
  type Command,
  type CommandClause,
  type CommandName,
  humanizeIdentifier,
  type CommandParams,
  type DeclaredVariable,
  type DslDiagnostic,
  type CommandSelectorHealth,
  type HealingSuggestion,
  type ParamDefinition,
  type ParamSpec,
  type VariableType,
} from '@botream/shared';
import { CommandDoc } from '@/components/CommandDocs/CommandDoc';
import { CommandIconTile, commandLabel, iconForParams } from '@/components/Editor/commandVisuals';
import { blockSections, canAddSection, editorActions } from '@/components/Editor/editorActions';
import { EDITABLE_TYPES, TypedValueInput } from '@/components/Variables/values/TypedValueInput';
import { useTaskVariables } from '@/hooks/useGlobalValues';
import { useHealingSuggestions } from '@/hooks/useHealings';
import { useCommandSelectorHealth } from '@/hooks/useSelectorHealth';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { ElementPropertiesEditor } from './ElementPropertiesEditor';
import { HealingSuggestionCard } from './HealingSuggestionCard';
import { SelectorHealthAlert } from './SelectorHealthAlert';
import { DurationEditor } from './DurationEditor';
import { ErrorOptionFields } from './ErrorOptionFields';
import { FormulaButton, FormulaField } from './FormulaField';
import { HumanTaskFormEditor } from './HumanTaskFormEditor';
import { AggregatesEditor } from './AggregatesEditor';
import { ExtractColumnsEditor } from './ExtractWizard/ExtractColumnsEditor';
import { ParamField, paramLabel } from './ParamField';
import { RunTaskMappings } from './RunTaskMappings';
import { t } from '@/i18n';
import { commandText } from '@/i18n/commandTexts';

interface FieldProblem {
  message: string;
  severity: DslDiagnostic['severity'];
}

interface FieldListProps {
  definitions: readonly ParamDefinition[];
  params: CommandParams;
  errors: Map<string, FieldProblem>;
  variables: readonly DeclaredVariable[];
  /** The param holding a typed variable's value (`set --value`, `input --default`) and its type. */
  typedValue?: { param: string; type: VariableType };
  onChange: (name: string, value: string | undefined) => void;
  /** Several params at once (the object properties table rewrites the selector too). */
  onPatch: (patch: Record<string, string | undefined>) => void;
  /** The command, for labels that depend on it (see paramLabel). */
  command?: string;
}

/**
 * `datatable --action:addcolumn --value`: the value is worked out per row, so `$row$` (with the table's
 * columns) is offered there like a variable of the task.
 */
function withRowVariable(variables: readonly DeclaredVariable[], params: CommandParams): readonly DeclaredVariable[] {
  const table = variables.find((variable) => variable.name.toLowerCase() === params.name?.trim().toLowerCase());
  const fields = table ? variableParts(table).keys : [];
  return [{ name: 'row', type: 'record', source: 'the row being calculated', fields }, ...variables.filter((variable) => variable.name.toLowerCase() !== 'row')];
}

function FieldList({ definitions, params, errors, variables: taskVariables, typedValue, onChange, onPatch, command }: FieldListProps) {
  return (
    <>
      {definitions.filter((definition) => !definition.hidden).map((definition) => {
        const variables =
          (command === 'datatable' || command === 'variable') && params.action === 'addcolumn' && definition.name === 'value' ? withRowVariable(taskVariables, params) : taskVariables;
        const problem = errors.get(definition.name);
        const isTyped = typedValue?.param === definition.name;
        // Values, text, numbers and true/false may be formulas (=$price$ * 1.2): an fx button opens the builder.
        const formulaCapable = acceptsFormula(definition);
        const formula = formulaCapable && isFormula(params[definition.name]) ? params[definition.name] : undefined;
        return (
          <Form.Item
            key={definition.name}
            label={
              <span className="inline-flex items-center gap-1.5">
                {/* The duration field edits --seconds or --milliseconds, whichever unit is chosen. */}
                {definition.picker === 'duration' ? t('Duration') : paramLabel(definition.name, command)}
                {definition.description && (
                  <Tooltip title={commandText(definition.description)}>
                    <InfoCircleOutlined style={{ color: palette.textSubtle, fontSize: 12 }} />
                  </Tooltip>
                )}
                {/* One fx entry point: on the label until the field holds a formula, then inside the formula field. */}
                {formulaCapable && formula === undefined && (
                  <FormulaButton
                    label={paramLabel(definition.name, command)}
                    value={params[definition.name]}
                    variables={variables}
                    onChange={(value) => onChange(definition.name, value)}
                  />
                )}
              </span>
            }
            required={definition.required}
            validateStatus={problem ? problem.severity : undefined}
            // The typed editor shows its own format problems.
            help={isTyped && formula === undefined && problem?.severity === 'error' ? undefined : problem?.message}
            className="mb-4"
          >
            {formula !== undefined ? (
              <FormulaField
                label={paramLabel(definition.name, command)}
                value={formula}
                variables={variables}
                onChange={(value) => onChange(definition.name, value)}
              />
            ) : definition.picker === 'webProperties' || definition.picker === 'desktopProperties' ? (
              <ElementPropertiesEditor
                kind={definition.picker === 'desktopProperties' ? 'desktop' : command === 'capture' && params.technology === 'uia' ? 'browserui' : 'web'}
                params={params}
                onChange={onPatch}
              />
            ) : definition.picker === 'humanTaskForm' ? (
              <HumanTaskFormEditor params={params} onChange={onPatch} />
            ) : definition.picker === 'aggregates' ? (
              <AggregatesEditor params={params} variables={variables} onChange={onPatch} />
            ) : definition.picker === 'webExtract' ? (
              <ExtractColumnsEditor params={params} onChange={onPatch} />
            ) : definition.picker === 'duration' ? (
              <DurationEditor params={params} onChange={onPatch} />
            ) : isTyped ? (
              <TypedValueInput
                // A new type starts a new editor (list rows, table columns…).
                key={typedValue.type}
                type={typedValue.type}
                value={params[definition.name]}
                variables={variables}
                onChange={(value) => onChange(definition.name, value)}
              />
            ) : (
              <ParamField
                definition={definition}
                value={params[definition.name]}
                variables={variables}
                onChange={(value) => onChange(definition.name, value)}
              />
            )}
          </Form.Item>
        );
      })}
    </>
  );
}

/** The command a clause belongs to, whose documentation covers it. */
const CLAUSE_OWNER: Record<CommandClause['type'], CommandName> = { elseif: 'if', else: 'if', catch: 'try', finally: 'try', case: 'switch', default: 'switch' };

/** The "?" of the panel: the command's documentation in a popup, with the action in use marked. */
function CommandHelp({ type, activeVariant }: { type: CommandName; activeVariant?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title={t('Documentation of this command')}>
        <Button type="text" size="small" shape="circle" icon={<QuestionCircleOutlined />} aria-label={t('Help for {command}', { command: commandLabel(type) })} onClick={() => setOpen(true)} />
      </Tooltip>
      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        width={820}
        title={t('{command} · documentation', { command: commandLabel(type) })}
        styles={{ body: { maxHeight: '70vh', overflowY: 'auto', paddingRight: 8 } }}
        destroyOnHidden
      >
        <CommandDoc definition={COMMAND_DEFINITIONS[type]} activeVariant={activeVariant} />
      </Modal>
    </>
  );
}

function PanelHeader({ title, description, icon, help }: { title: string; description?: string; icon?: ReactNode; help?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-5 pt-5 pb-4" style={{ borderBottom: `1px solid ${palette.border}` }}>
      {icon}
      <div className="min-w-0 flex-1">
        <div style={{ fontWeight: 650, color: palette.textStrong, fontSize: 15 }}>{title}</div>
        {description && <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 2 }}>{description}</div>}
      </div>
      {help && <div className="-mt-1 -mr-2 shrink-0">{help}</div>}
    </div>
  );
}


interface NodePropertiesProps {
  diagnostics: DslDiagnostic[];
  variables: readonly DeclaredVariable[];
}

/** Type/action selector + generated fields for any command or clause spec. */
function ParamsForm({
  node,
  spec,
  diagnostics,
  variables,
  errorOption = false,
}: NodePropertiesProps & { node: Command | CommandClause; spec: ParamSpec; /** Offer the "On error" option (simple commands). */ errorOption?: boolean }) {
  const { discriminator } = spec;
  const discriminatorValue = discriminator ? node.params[discriminator.param] : undefined;
  // Params another field's editor sets (humantask --required with the --fields form) are not fields of their own.
  const params = getSpecParams(spec, discriminatorValue).filter((param) => !param.hidden && !param.managedBy);
  const required = params.filter((param) => param.required || param.primary);
  const optional = params.filter((param) => !param.required && !param.primary);
  // A problem with a managed param is shown at the field that edits it.
  const managers = new Map(
    getSpecParams(spec, discriminatorValue)
      .filter((param) => param.managedBy)
      .map((param) => [param.name, param.managedBy!] as const),
  );

  // Unfilled required fields are shown as "to complete" (the * marker), not as red errors.
  const errors = new Map<string, FieldProblem>();
  const general: string[] = [];
  const toComplete: string[] = [];
  let missingCount = 0;
  // Errors first, so a field with both shows the error.
  const ordered = [...diagnostics].sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'));
  for (const diagnostic of ordered) {
    const param = diagnostic.param ? (managers.get(diagnostic.param) ?? diagnostic.param) : undefined;
    if (diagnostic.code === 'missing-param') {
      missingCount++;
      if (!diagnostic.param) toComplete.push(diagnostic.message);
    } else if (param && !errors.has(param)) {
      errors.set(param, { message: diagnostic.message.replace(/^--\w+: /, ''), severity: diagnostic.severity });
    } else if (!diagnostic.param) {
      general.push(diagnostic.message);
    }
  }

  const typedParam = node.type === 'set' ? 'value' : node.type === 'input' ? 'default' : undefined;
  const declaredType = node.params.type as VariableType | undefined;
  const typedValue = typedParam && declaredType && EDITABLE_TYPES.includes(declaredType) ? { param: typedParam, type: declaredType } : undefined;

  const setParam = (name: string, value: string | undefined) => {
    const next = { ...node.params };
    if (value === undefined) delete next[name];
    else next[name] = value;
    editorActions.setParams(node.id, next);
  };

  const setParams = (patch: Record<string, string | undefined>) => {
    const next = { ...node.params };
    for (const [name, value] of Object.entries(patch)) {
      if (value === undefined) delete next[name];
      else next[name] = value;
    }
    editorActions.setParams(node.id, next);
  };

  const changeVariant = (value: string | undefined) => {
    // Keep only params that still apply to the new variant.
    const allowed = new Set(getSpecParams(spec, value).map((param) => param.name));
    const next: CommandParams = {};
    if (discriminator && value !== undefined) next[discriminator.param] = value;
    for (const [name, paramValue] of Object.entries(node.params)) {
      // The on-error option belongs to the command, whatever its action.
      const reserved = errorOption && (name === ON_ERROR_PARAM || name === ERROR_TO_PARAM);
      if (name !== discriminator?.param && (allowed.has(name) || spec.allowsExtraParams || reserved)) next[name] = paramValue;
    }
    editorActions.setParams(node.id, next);
  };

  if (!discriminator && params.length === 0 && !spec.allowsExtraParams && !errorOption) return null;
  const errorFields = errorOption ? <ErrorOptionFields params={node.params} errors={errors} variables={variables} onPatch={setParams} /> : null;
  const optionalCount = optional.length + (errorOption ? 1 : 0);
  const optionalInUse =
    optional.some((param) => node.params[param.name] !== undefined || errors.has(param.name)) ||
    (errorOption && [ON_ERROR_PARAM, ERROR_TO_PARAM].some((name) => node.params[name] !== undefined || errors.has(name)));

  const variantNames = discriminator ? Object.keys(discriminator.variants) : [];
  const variantDescription = discriminatorValue ? commandText(discriminator?.variants[discriminatorValue]?.description) : undefined;

  return (
    <Form layout="vertical" className="px-5 pt-4" requiredMark>
      {missingCount > 0 && (
        <div className="mb-4 rounded-lg px-3 py-2" style={{ background: '#fffaeb', color: '#b54708', fontSize: 13 }}>
          {toComplete.length > 0 ? toComplete.join(' ') : t('Fill in the required fields (*) to complete this block.')}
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
          validateStatus={errors.get(discriminator.param)?.severity}
          help={errors.get(discriminator.param)?.message ?? variantDescription}
          className="mb-4"
        >
          <Select
            showSearch
            value={discriminatorValue}
            allowClear={!discriminator.required}
            placeholder={discriminator.required ? t('Select…') : (commandText(discriminator.omittedLabel) ?? t('Default'))}
            options={variantNames.map((name) => ({ value: name, label: humanizeIdentifier(name) }))}
            onChange={(value: string | undefined) => changeVariant(value)}
          />
        </Form.Item>
      )}
      <FieldList definitions={required} params={node.params} errors={errors} variables={variables} typedValue={typedValue} onChange={setParam} onPatch={setParams} command={node.type} />
      {spec.allowsExtraParams && (
        <RunTaskMappings params={node.params} variables={variables} onChange={(next) => editorActions.setParams(node.id, next)} />
      )}
      {/* With no required fields there is nothing to hide the optional ones behind (e.g. catch). */}
      {optionalCount > 0 && required.length === 0 && !discriminator && (
        <>
          <FieldList definitions={optional} params={node.params} errors={errors} variables={variables} typedValue={typedValue} onChange={setParam} onPatch={setParams} command={node.type} />
          {errorFields}
        </>
      )}
      {optionalCount > 0 && (required.length > 0 || discriminator) && (
        <Collapse
          ghost
          size="small"
          className="-mx-4 mb-2"
          defaultActiveKey={optionalInUse ? ['optional'] : []}
          items={[
            {
              key: 'optional',
              label: <span style={{ fontWeight: 500, color: palette.textMuted }}>{t('Optional settings ({count})', { count: optionalCount })}</span>,
              children: (
                <>
                  <FieldList definitions={optional} params={node.params} errors={errors} variables={variables} typedValue={typedValue} onChange={setParam} onPatch={setParams} command={node.type} />
                  {errorFields}
                </>
              ),
            },
          ]}
        />
      )}
    </Form>
  );
}

function CommandProperties({
  command,
  diagnostics,
  variables,
  healing,
  selectorHealth,
}: NodePropertiesProps & { command: Command; healing?: HealingSuggestion; selectorHealth?: CommandSelectorHealth }) {
  const definition = COMMAND_DEFINITIONS[command.type];
  return (
    <>
      <PanelHeader
        title={commandLabel(command.type)}
        description={commandText(definition.description)}
        icon={<CommandIconTile type={command.type} size={34} icon={iconForParams(command.type, command.params)} />}
        help={<CommandHelp type={command.type} activeVariant={definition.discriminator ? command.params[definition.discriminator.param] : undefined} />}
      />
      {healing && <HealingSuggestionCard command={command} suggestion={healing} />}
      {/* The healing suggestion card already explains a healed element and offers the fix. */}
      {selectorHealth && !(healing && selectorHealth.status === 'Healed') && <SelectorHealthAlert health={selectorHealth} />}
      <ParamsForm node={command} spec={definition} diagnostics={diagnostics} variables={variables} errorOption={acceptsErrorOption(command.type)} />
      {blockSections(command.type).length > 0 && (
        <div className="px-5 pb-2">
          <div className="mb-2" style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>
            {t('Sections')}
          </div>
          <div className="flex flex-wrap gap-2">
            {blockSections(command.type).map((clause) => (
              <Button key={clause} icon={<PlusOutlined />} disabled={!canAddSection(command, clause)} onClick={() => editorActions.addClause(command.id, clause)}>
                {clause === 'case' ? t('Add case') : commandLabel(clause)}
              </Button>
            ))}
          </div>
          <div className="mt-1.5" style={{ color: palette.textSubtle, fontSize: 12 }}>
            {command.type === 'if'
              ? t('Else if is checked when the conditions above did not match; else runs when none matched.')
              : command.type === 'switch'
                ? t('The first case whose value equals the switch value runs; default runs when none matched. Select a case to edit its value.')
                : t('Catch runs when a command in the try section fails; finally always runs at the end.')}
          </div>
          {command.type === 'switch' && (command.branches?.length ?? 0) > 0 && (
            <ul className="m-0 mt-2 list-none p-0">
              {command.branches!.map((clause) => (
                <li key={clause.id}>
                  <Button type="link" size="small" className="px-0" onClick={() => useEditorStore.getState().select(clause.id)}>
                    {clause.type === 'case' ? t('Case {value}', { value: summarizeCommand(clause) }) : commandLabel(clause.type)}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 px-5 pt-2 pb-6">
        <Button icon={<CopyOutlined />} onClick={() => editorActions.duplicate(command.id)}>
          {t('Duplicate')}
        </Button>
        <Tooltip title="Ctrl+/">
          <Button icon={command.disabled ? <EyeOutlined /> : <EyeInvisibleOutlined />} onClick={editorActions.toggleDisabledSelection}>
            {command.disabled ? t('Enable') : t('Disable')}
          </Button>
        </Tooltip>
        <Button danger icon={<DeleteOutlined />} onClick={() => editorActions.remove(command.id)}>
          {t('Delete')}
        </Button>
      </div>
    </>
  );
}

function clauseDescription(type: CommandClause['type']): string {
  switch (type) {
    case 'catch':
      return t('Runs when a command inside the try section fails. Name a variable under Error to get the details (Message, Type, CommandLine, CommandType, Timestamp), e.g. err for $err.Message$.');
    case 'finally':
      return t('Always runs after the try section (and catch), whether a command failed or not: close browsers, workbooks, connections here.');
    case 'else':
      return t('Runs when no previous condition matched.');
    case 'elseif':
      return t('Checked when the previous conditions did not match.');
    case 'case':
      return t('Runs when the switch value equals this value (the first matching case wins).');
    case 'default':
      return t('Runs when no case matched the switch value.');
  }
}

function ClauseProperties({ clause, diagnostics, variables }: NodePropertiesProps & { clause: CommandClause }) {
  const definition = CLAUSE_DEFINITIONS[clause.type];
  // A try keeps a catch or a finally, a switch at least one case.
  const removable = useEditorStore((state) => canRemoveClause(state.commands, clause.id));
  return (
    <>
      <PanelHeader title={commandLabel(clause.type)} description={clauseDescription(clause.type)} help={<CommandHelp type={CLAUSE_OWNER[clause.type]} />} />
      <ParamsForm node={clause} spec={definition} diagnostics={diagnostics} variables={variables} />
      {!definition.required && (
        <div className="px-5 pt-2 pb-6">
          <Button danger icon={<DeleteOutlined />} disabled={!removable} onClick={() => editorActions.remove(clause.id)}>
            {t('Remove {clause}', { clause: commandLabel(clause.type).toLowerCase() })}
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
  const allDisabled = blocks.every((block) => block.disabled);
  const copy = async (cut: boolean) => {
    const text = editorActions.selectionText();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    if (cut) editorActions.removeSelection();
    message.success(
      blocks.length === 1
        ? cut ? t('1 block cut') : t('1 block copied')
        : cut ? t('{count} blocks cut', { count: blocks.length }) : t('{count} blocks copied', { count: blocks.length }),
    );
  };

  return (
    <>
      <PanelHeader title={t('{count} blocks selected', { count: blocks.length })} description={t('Nested blocks move and copy together with their parent.')} />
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
          {t('Copy')}
        </Button>
        <Button icon={<ScissorOutlined />} onClick={() => void copy(true)}>
          {t('Cut')}
        </Button>
        <Button icon={<BlockOutlined />} onClick={editorActions.duplicateSelection}>
          {t('Duplicate')}
        </Button>
        <Button danger icon={<DeleteOutlined />} onClick={editorActions.removeSelection}>
          {t('Delete')}
        </Button>
        <Button className="col-span-2" icon={allDisabled ? <EyeOutlined /> : <EyeInvisibleOutlined />} onClick={editorActions.toggleDisabledSelection}>
          {allDisabled ? t('Enable') : t('Disable')}
        </Button>
      </div>
      <div className="px-5 pt-4 pb-6" style={{ color: palette.textSubtle, fontSize: 12, lineHeight: 1.7 }}>
        {t('Ctrl+click to add or remove · Shift+click to select a range · Ctrl+A to select all')}
        <br />
        {t('Ctrl+C / Ctrl+X / Ctrl+V · Del · Ctrl+D · Ctrl+/ to disable · drag to move together')}
      </div>
    </>
  );
}

export function PropertiesPanel() {
  const commands = useEditorStore((state) => state.commands);
  const selectedId = useEditorStore((state) => state.selectedId);
  const selectedIds = useEditorStore((state) => state.selectedIds);

  const found = useMemo(() => (selectedId ? findNode(commands, selectedId) : null), [commands, selectedId]);
  const variables = useTaskVariables(commands);
  const healings = useHealingSuggestions(commands);
  const workspace = useEditorStore((state) => state.workspace);
  const selectorHealth = useCommandSelectorHealth(commands, workspace);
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
          description={<span style={{ color: palette.textMuted }}>{t('Select a block to edit its properties')}</span>}
        />
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto" key={found.node.id}>
      {found.isClause ? (
        <ClauseProperties clause={found.node as CommandClause} diagnostics={diagnostics} variables={variables} />
      ) : (
        <CommandProperties command={found.node as Command} diagnostics={diagnostics} variables={variables} healing={healings.get(found.node.id)}
          selectorHealth={selectorHealth.get(found.node.id)}
        />
      )}
    </div>
  );
}
