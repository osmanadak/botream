import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type SyntheticEvent } from 'react';
import { App, AutoComplete, Button, Dropdown, Input, InputNumber, Radio, Select, Space, Tooltip, type MenuProps } from 'antd';
import { AimOutlined, AppstoreOutlined, CloseOutlined, FolderOpenOutlined, PlusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import {
  collectSessions,
  filledVariableType,
  findNode,
  formatDesktopLocator,
  humanizeIdentifier,
  isBrowserUiElement,
  isVariableReference,
  NUMBER_LITERAL,
  referenceTo,
  type DeclaredVariable,
  type DesktopTechnology,
  type ParamDefinition,
  type VariableType,
  type WebTechnology,
} from '@task1/shared';
import { TaskPickerModal } from '@/components/Tasks/TaskPickerModal';
import { AddVariableModal } from '@/components/Variables/AddVariableModal';
import { variableTypeFits } from '@/components/Variables/values/valueModel';
import { useBusinessUnits } from '@/hooks/usePerformance';
import { t } from '@/i18n';
import { useQueues } from '@/hooks/useQueues';
import { useVaultCredentials, useVaults } from '@/hooks/useVaults';
import { captureService } from '@/services/captureService';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { PathBrowserModal } from './PathBrowserModal';
import { ScriptEditor } from './ScriptEditor';
import { useVariableCompletion } from './VariableCompletion';
import { VariablePickerModal } from './VariablePickerModal';
import { DESKTOP_TECHNOLOGY_OPTIONS, technologyOf, WEB_TECHNOLOGY_OPTIONS, webTechnologyOf } from './captureTechnology';
import { applyCaptureTechnology, applyDesktopCapture, applyPointCapture, applyRegionCapture, applyWebCapture, applyWindowChoice, captureBrowserUrlFor, captureWindowFor } from './desktopCapture';
import { PicturePreview } from './PicturePreview';
import { RegionSummary } from './RegionSummary';
import { WindowPickerModal } from './WindowPickerModal';
import { ElementCaptureModal } from './ElementCaptureModal';
import { AssigneeInput, OutcomesInput } from './HumanTaskInputs';
import { TableColumnInput } from './TableColumnInput';
import { useExtractWizard } from './ExtractWizard/extractWizardStore';

const LABELS: Record<string, string> = {
  dompath: 'Selector',
  retryinterval: 'Retry interval (s)',
  timeout: 'Timeout (s)',
  connectionstring: 'Connection string',
  totalwidth: 'Total width',
  paddingchar: 'Padding character',
  newname: 'New name',
  workingdir: 'Working directory',
  waitforexit: 'Wait for exit',
  captureoutput: 'Capture output',
  bodytype: 'Body type',
  authtype: 'Auth type',
  apikey: 'API key header',
  followredirects: 'Follow redirects',
  ignoresslerrors: 'Ignore SSL errors',
  subfolder: 'Include subfolders',
  col: 'Column',
  args: 'Arguments',
  url: 'URL',
  errormessage: 'Save error message to',
  errorline: 'Save error line number to',
  errorto: 'Save error to',
  then: 'Then',
  timestamp: 'Add timestamp',
  timestampformat: 'Timestamp format',
  keys: 'Keys to send',
  activate: 'Activate window first',
  autoclose: 'Auto close after (s)',
  stablefor: 'Stable for (s)',
  tolerance: 'Tolerance (%)',
  until: 'Wait until',
  query: 'Query parameters',
  valuetype: 'Value type',
  code: 'JavaScript code',
  properties: 'Object properties',
};

/** Labels of params whose meaning depends on the command (retry --interval is seconds, sendkeys --interval milliseconds). */
const COMMAND_LABELS: Record<string, Record<string, string>> = {
  sendkeys: { interval: 'Interval between keys (ms)' },
  retry: { interval: 'Interval between attempts (s)' },
  datatable: { with: 'Join with', on: 'Match columns', return: 'Return column', aggregates: 'Calculations per group', function: 'Calculation', default: 'If not found' },
  excel: { engine: 'Engine', visible: 'Show Excel', macro: 'Macro', scope: 'Export' },
};

export function paramLabel(name: string, command?: string): string {
  return (command ? COMMAND_LABELS[command]?.[name] : undefined) ?? LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Types a field naming a variable lists by type with a New button (the variable is declared with
 * `set`); browsers and windows come from the commands that open them.
 */
const DECLARABLE_TYPES: readonly VariableType[] = ['string', 'number', 'boolean', 'datetime', 'list', 'dictionary', 'record', 'datatable'];

/** Params that usually hold longer text get a multi-line input. */
const MULTILINE = new Set(['message', 'text', 'body', 'script', 'query', 'content', 'arguments']);

const PLACEHOLDERS: Partial<Record<ParamDefinition['kind'], string>> = {
  identifier: 'variableName',
  variable: '$variable$',
  expression: '$value$ > 10',
};

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 13 };

/** "Insert key" menu for `keys` params; item keys are the bracket contents. */
const keyItems = (keys: string[]) => keys.map((key) => ({ key, label: `[${key}]` }));
const KEY_MENU: MenuProps['items'] = [
  { type: 'group', label: t('Common'), children: keyItems(['ENTER', 'TAB', 'ESC', 'SPACE', 'BACKSPACE', 'DELETE']) },
  { type: 'group', label: t('Navigation'), children: keyItems(['UP', 'DOWN', 'LEFT', 'RIGHT', 'HOME', 'END', 'PAGEUP', 'PAGEDOWN']) },
  {
    key: 'function-keys',
    label: t('Function keys'),
    children: keyItems(Array.from({ length: 12 }, (_, index) => `F${index + 1}`)),
  },
  {
    key: 'shortcuts',
    label: t('Shortcuts'),
    children: keyItems(['CTRL+A', 'CTRL+C', 'CTRL+V', 'CTRL+X', 'CTRL+Z', 'CTRL+S', 'ALT+TAB', 'ALT+F4', 'SHIFT+TAB']),
  },
];

interface ParamFieldProps {
  definition: ParamDefinition;
  value: string | undefined;
  variables: readonly DeclaredVariable[];
  onChange: (value: string | undefined) => void;
}

type TextElement = HTMLInputElement | HTMLTextAreaElement;

/** Input control matching a param's kind. Empty input means "not set". F2 inserts a variable. */
export function ParamField({ definition, value, variables, onChange }: ParamFieldProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  // Browse: the Windows dialog on the agent machine (usually the user's own computer) while this
  // request runs; the in-page browser of the agent's disk when the agent cannot show one.
  const [browsing, setBrowsing] = useState(false);
  const browseRequest = useRef<AbortController | null>(null);
  useEffect(() => () => browseRequest.current?.abort(), []);
  const browseInPage = () => {
    browseRequest.current?.abort();
    browseRequest.current = null;
    setBrowsing(false);
    setBrowseOpen(true);
  };
  const browse = async () => {
    if (!definition.pathType || browseRequest.current) return;
    const controller = new AbortController();
    browseRequest.current = controller;
    setBrowsing(true);
    try {
      const picked = await captureService.pickPath(
        { type: definition.pathType, newFile: definition.newFile ?? false, ...(value?.trim() ? { initialPath: value.trim() } : {}) },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (picked) onChange(picked);
    } catch {
      // No agent with a desktop, several agents, an older agent, the dialog already open…
      if (!controller.signal.aborted) setBrowseOpen(true);
    } finally {
      if (browseRequest.current === controller) {
        browseRequest.current = null;
        setBrowsing(false);
      }
    }
  };
  const [taskPickerOpen, setTaskPickerOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [newWindowOpen, setNewWindowOpen] = useState(false);
  const windowVariables = useMemo(() => variables.filter((variable) => variable.type === 'window'), [variables]);
  // A field naming the variable the command fills (loop --variable, --output…): the type it gets.
  const filledType = useEditorStore((state) => {
    if (definition.kind !== 'identifier' || definition.variableType || !state.selectedId) return undefined;
    const node = findNode(state.commands, state.selectedId)?.node;
    return node ? filledVariableType(node, definition.name) : undefined;
  });
  // The variable type the field expects: the variable picker lists those and new variables get it.
  const variableType =
    definition.variableType ?? filledType ?? (definition.kind === 'number' ? 'number' : definition.kind === 'boolean' ? 'boolean' : undefined);
  // Names a variable of a known type that can be declared with a value: listed by type, with New.
  const typedIdentifier = definition.kind === 'identifier' && variableType !== undefined && DECLARABLE_TYPES.includes(variableType);
  const typedVariables = useMemo(() => (variableType ? variables.filter((variable) => variableTypeFits(variableType, variable.type)) : []), [variables, variableType]);
  const [newTypedOpen, setNewTypedOpen] = useState(false);
  const { message } = App.useApp();
  const currentTaskId = useEditorStore((state) => state.taskId);
  const commands = useEditorStore((state) => state.commands);
  // Capture buttons bring the window of the command's --window variable to the front.
  const isCapturePicker =
    definition.picker === 'webElement' ||
    definition.picker === 'desktopElement' ||
    definition.picker === 'webAnchor' ||
    definition.picker === 'desktopAnchor' ||
    definition.picker === 'screenRegion' ||
    definition.picker === 'screenPoint' ||
    definition.picker === 'screenImage';
  const windowReference = useEditorStore((state) =>
    isCapturePicker && state.selectedId ? findNode(state.commands, state.selectedId)?.node.params.window : undefined,
  );
  // Desktop captures: the command's --technology, chosen next to the Capture button.
  const desktopTechnology = useEditorStore((state) =>
    (definition.picker === 'desktopElement' || definition.picker === 'desktopAnchor') && state.selectedId
      ? technologyOf(findNode(state.commands, state.selectedId)?.node.params.technology)
      : 'auto',
  );
  // capture --dompath: --technology (html, uia; auto also takes the browser's own windows). Not for conditions and waits.
  const webTechnology = useEditorStore((state) => {
    if ((definition.picker !== 'webElement' && definition.picker !== 'webAnchor') || !state.selectedId) return undefined;
    const node = findNode(state.commands, state.selectedId)?.node;
    return node?.type === 'capture' && node.params.action !== 'extract' ? webTechnologyOf(node.params.technology) : undefined;
  });
  const captureWindow = useMemo(
    () => (isCapturePicker ? captureWindowFor(commands, windowReference) : undefined),
    [isCapturePicker, commands, windowReference],
  );
  // Web capture for a --browser page: its address, so the capture shows that tab.
  const browserReference = useEditorStore((state) =>
    (definition.picker === 'webElement' || definition.picker === 'webAnchor') && state.selectedId ? findNode(state.commands, state.selectedId)?.node.params.browser : undefined,
  );
  const captureBrowserUrl = useMemo(() => captureBrowserUrlFor(commands, browserReference), [commands, browserReference]);
  // capture --action:extract: --dompath matches every item, so its button opens the Extract data wizard.
  const extractCommandId = useEditorStore((state) => {
    if (definition.picker !== 'webElement' || !state.selectedId) return undefined;
    const node = findNode(state.commands, state.selectedId)?.node;
    return node?.type === 'capture' && node.params.action === 'extract' ? node.id : undefined;
  });
  const isWindowVariableField = definition.picker === 'windowVariable' || definition.picker === 'screenRegion';
  const sessionKind = definition.session;
  // Vault suggestions for set --type:credential (the credential list follows the chosen vault).
  const isVaultField = definition.picker === 'vault' || definition.picker === 'vaultCredential';
  const { data: vaults } = useVaults(isVaultField);
  const chosenVault = useEditorStore((state) =>
    definition.picker === 'vaultCredential' && state.selectedId ? findNode(state.commands, state.selectedId)?.node.params.vault : undefined,
  );
  const { data: vaultCredentials } = useVaultCredentials(vaults?.find((vault) => vault.name === chosenVault)?.id);
  const { data: queues } = useQueues(definition.picker === 'queue');
  const { data: businessUnits } = useBusinessUnits(definition.picker === 'businessUnit');
  const vaultOptions =
    definition.picker === 'vault'
      ? (vaults ?? []).map((vault) => ({ value: vault.name, label: vault.name }))
      : (vaultCredentials ?? []).map((credential) => ({
          value: credential.name,
          label: credential.username ? `${credential.name}  ·  ${credential.username}` : credential.name,
        }));
  const sessionOptions = useMemo(
    () => (sessionKind ? collectSessions(commands, sessionKind).map((name) => ({ value: name })) : []),
    [commands, sessionKind],
  );
  const selection = useRef<{ start: number; end: number } | null>(null);
  const set = (next: string | undefined) => onChange(next === undefined || next === '' ? undefined : next);

  const placeholder = definition.default !== undefined ? t('Default: {value}', { value: definition.default }) : PLACEHOLDERS[definition.kind];
  const acceptsVariables = definition.kind !== 'enum';

  const rememberSelection = (event: SyntheticEvent<TextElement>) => {
    const target = event.currentTarget;
    selection.current = { start: target.selectionStart ?? target.value.length, end: target.selectionEnd ?? target.value.length };
  };

  const handleKeyDown = (event: KeyboardEvent<TextElement>) => {
    if (event.key !== 'F2' || !acceptsVariables) return;
    event.preventDefault();
    rememberSelection(event);
    setPickerOpen(true);
  };

  /** Inserts text at the last cursor position and moves the cursor after it (so repeated inserts append). */
  const insertAtCursor = (text: string) => {
    const current = value ?? '';
    const { start, end } = selection.current ?? { start: current.length, end: current.length };
    set(current.slice(0, start) + text + current.slice(end));
    selection.current = { start: start + text.length, end: start + text.length };
  };

  const insertVariable = (reference: string, variable: DeclaredVariable) => {
    if (definition.kind === 'identifier') return set(variable.name);
    // A credential is a name or a variable, never both.
    if (definition.kind === 'variable' || definition.kind === 'boolean' || definition.kind === 'number' || definition.picker === 'vaultCredential') return set(reference);
    insertAtCursor(reference);
  };

  const variableButton = acceptsVariables ? (
    <Tooltip title={t('Insert variable (F2)')}>
      <button
        type="button"
        aria-label={t('Insert variable')}
        onClick={() => setPickerOpen(true)}
        className="cursor-pointer rounded border-0 bg-transparent px-1 hover:bg-gray-100"
        style={{ color: palette.textSubtle, fontFamily: MONOSPACE.fontFamily, fontSize: 12 }}
      >
        $
      </button>
    </Tooltip>
  ) : null;

  // Typing `$` lists the variables (and `$name.` their fields); not for variable names or code.
  const completion = useVariableCompletion({
    value,
    variables,
    onChange: set,
    enabled: acceptsVariables && definition.kind !== 'identifier' && !definition.language,
  });

  const textProps = {
    value,
    placeholder,
    onKeyDown: (event: KeyboardEvent<TextElement>) => {
      if (!completion.handlers.onKeyDown(event)) handleKeyDown(event);
    },
    onSelect: (event: SyntheticEvent<TextElement>) => {
      rememberSelection(event);
      completion.handlers.onCaret(event);
    },
    onKeyUp: completion.handlers.onCaret,
    onClick: completion.handlers.onCaret,
    onBlur: completion.handlers.onBlur,
    onChange: (event: ChangeEvent<TextElement>) => {
      set(event.target.value);
      completion.handlers.onCaret(event);
    },
  };

  let control;
  switch (definition.kind) {
    case 'enum':
      control = (
        <Select
          value={value}
          allowClear={!definition.required}
          placeholder={placeholder ?? t('Select…')}
          options={definition.values?.map((option) => ({ value: option, label: humanizeIdentifier(option) }))}
          onChange={(next: string | undefined) => set(next)}
        />
      );
      break;
    case 'number':
      // Only numbers can be typed; a variable ($count$) instead through the $ button (F2).
      control =
        value === undefined || NUMBER_LITERAL.test(value) ? (
          <div
            className="flex items-center gap-1"
            onKeyDown={(event) => {
              // The whole value is replaced, so the cursor position does not matter here.
              if (event.key !== 'F2') return;
              event.preventDefault();
              setPickerOpen(true);
            }}
          >
            <InputNumber<string>
              stringMode
              className="w-full"
              value={value ?? null}
              placeholder={placeholder}
              onChange={(next) => set(next ?? undefined)}
            />
            {definition.picker === 'screenPoint' && (
              <Tooltip title={t('Pick: click the point on the agent\'s screen (fills both coordinates)')}>
                <Button icon={<AimOutlined />} onClick={() => setCaptureOpen(true)}>
                  {t('Pick')}
                </Button>
              </Tooltip>
            )}
            {variableButton}
          </div>
        ) : (
          <Input
            {...textProps}
            style={{ ...MONOSPACE, color: isVariableReference(value) ? '#b45309' : undefined }}
            suffix={
              <Tooltip title={t('Enter a number instead')}>
                <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('Clear')} onClick={() => set(undefined)} />
              </Tooltip>
            }
          />
        );
      break;
    case 'boolean':
      // true / false as a choice; a variable ($flag$) instead through the $ button (F2).
      control =
        value !== undefined && value !== 'true' && value !== 'false' ? (
          <Input
            value={value}
            status={isVariableReference(value) ? undefined : 'error'}
            style={{ ...MONOSPACE, color: isVariableReference(value) ? '#b45309' : undefined }}
            onChange={(event) => set(event.target.value)}
            suffix={
              <Tooltip title={t('Choose true or false instead')}>
                <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('Clear')} onClick={() => set(undefined)} />
              </Tooltip>
            }
          />
        ) : (
          <div
            className="flex items-center gap-1"
            onKeyDown={(event) => {
              if (event.key !== 'F2') return;
              event.preventDefault();
              setPickerOpen(true);
            }}
          >
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              size="middle"
              value={value ?? ''}
              onChange={(event) => set(event.target.value as string)}
              options={[
                ...(definition.required ? [] : [{ value: '', label: definition.default !== undefined ? t('Default ({value})', { value: definition.default }) : t('Not set') }]),
                { value: 'true', label: t('True') },
                { value: 'false', label: t('False') },
              ]}
            />
            {variableButton}
          </div>
        );
      break;
    case 'keys':
      control = (
        <Space.Compact className="w-full">
          <Input {...textProps} style={MONOSPACE} suffix={variableButton} />
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{ items: KEY_MENU, onClick: ({ key }) => insertAtCursor(`[${key}]`) }}
          >
            <Button>{t('Insert key')}</Button>
          </Dropdown>
        </Space.Compact>
      );
      break;
    case 'expression':
      control = (
        <div className="relative">
          <Input.TextArea {...textProps} autoSize={{ minRows: 1, maxRows: 6 }} style={{ ...MONOSPACE, paddingRight: 28 }} />
          <span className="absolute top-1 right-1">{variableButton}</span>
        </div>
      );
      break;
    default:
      if (definition.language) {
        // Source code is taken as written, so there is no variable button: inputs come in through --inputs.
        control = <ScriptEditor language={definition.language} value={value} onChange={set} />;
      } else if (definition.secret) {
        control = (
          <Space.Compact className="w-full">
            <Input.Password {...textProps} autoComplete="new-password" />
            {variableButton}
          </Space.Compact>
        );
      } else if (MULTILINE.has(definition.name)) {
        control = (
          <div className="relative">
            <Input.TextArea {...textProps} autoSize={{ minRows: 1, maxRows: 8 }} style={{ paddingRight: 28 }} />
            <span className="absolute top-1 right-1">{variableButton}</span>
          </div>
        );
      } else {
        const input = (
          <Input
            {...textProps}
            style={definition.kind === 'identifier' || definition.kind === 'variable' ? MONOSPACE : undefined}
            suffix={variableButton}
          />
        );
        const suggestions = definition.suggestions;
        control = suggestions ? (
          // Pick from the list, or type another value (e.g. any HTML attribute) or a $variable$.
          <AutoComplete
            value={value}
            allowClear
            className="w-full"
            placeholder={placeholder ?? t('Choose or type…')}
            popupMatchSelectWidth={false}
            options={suggestions.map((suggestion) => ({
              value: suggestion.value,
              label: (
                <div className="flex items-baseline justify-between gap-4">
                  <span style={MONOSPACE}>{suggestion.value}</span>
                  {suggestion.description && <span style={{ color: palette.textSubtle, fontSize: 12 }}>{suggestion.description}</span>}
                </div>
              ),
            }))}
            // An already chosen value still lists everything, so another one is one click away.
            filterOption={(input, option) =>
              !input || suggestions.some((suggestion) => suggestion.value === input) || String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
            }
            onChange={(next: string) => set(next)}
            onKeyDown={(event) => {
              if (event.key !== 'F2') return;
              event.preventDefault();
              setPickerOpen(true);
            }}
          />
        ) : isVaultField && definition.kind === 'value' ? (
          // A credential name in the chosen vault, or a credential variable ($cred$) through the $ button (F2).
          <div
            className="flex items-center gap-1"
            onKeyDown={(event) => {
              if (event.key !== 'F2') return;
              event.preventDefault();
              setPickerOpen(true);
            }}
          >
            <AutoComplete
              value={value}
              className="w-full"
              options={vaultOptions}
              placeholder={chosenVault ? t('Credential name') : t('Choose the vault, or a credential variable')}
              onChange={(next: string) => set(next)}
              filterOption={(input, option) => String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
            />
            {variableButton}
          </div>
        ) : isVaultField ? (
          <AutoComplete
            value={value}
            options={vaultOptions}
            placeholder={definition.picker === 'vault' ? t('Vault name') : chosenVault ? t('Credential name') : t('Choose the vault first')}
            onChange={(next: string) => set(next)}
            filterOption={(input, option) => String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
          />
        ) : sessionKind ? (
          <AutoComplete
            value={value}
            options={sessionOptions}
            placeholder={sessionOptions[0]?.value ?? t('Session name')}
            onChange={(next: string) => set(next)}
          />
        ) : definition.picker === 'businessUnit' ? (
          <AutoComplete
            value={value}
            options={(businessUnits ?? []).map((unit) => ({ value: unit.name }))}
            placeholder={t("The task's business unit")}
            onChange={(next: string) => set(next)}
            filterOption={(input, option) => String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
          />
        ) : definition.picker === 'queue' ? (
          <AutoComplete
            value={value}
            options={(queues ?? []).map((queue) => ({ value: queue.name, label: t('{queue}  ·  {count} new', { queue: queue.name, count: queue.counts.New }) }))}
            placeholder={queues && queues.length > 0 ? t('Queue name') : t('No queues yet - create one on the Queues page')}
            onChange={(next: string) => set(next)}
            filterOption={(input, option) => String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
          />
        ) : definition.picker === 'tableColumn' ? (
          <TableColumnInput definition={definition} value={value} variables={variables} onChange={set} />
        ) : definition.picker === 'outcomes' ? (
          <OutcomesInput value={value} onChange={set} />
        ) : definition.picker === 'assignee' ? (
          <AssigneeInput value={value} onChange={set} />
        ) : typedIdentifier ? (
          // The variable a typed data command works on (string, number, list…): those of its type are listed.
          <Space.Compact className="w-full">
            <AutoComplete
              value={value}
              allowClear
              className="w-full"
              style={MONOSPACE}
              // A variable the command fills may also be a new name.
              placeholder={filledType ? t('Choose a variable or type a new name') : t('Choose a variable')}
              options={typedVariables.map((variable) => ({ value: variable.name }))}
              notFoundContent={t('No variables of this type yet - use New')}
              filterOption={(input, option) => !input || String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
              onChange={(next: string) => set(next.replace(/\$/g, ''))}
              onKeyDown={(event) => {
                if (event.key !== 'F2') return;
                event.preventDefault();
                setPickerOpen(true);
              }}
            />
            <Tooltip title={t('Create a variable of this type')}>
              <Button icon={<PlusOutlined />} onClick={() => setNewTypedOpen(true)}>
                {t('New')}
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : definition.kind === 'value' && variableType === 'boolean' ? (
          // A true/false value to check: nearly always a variable, so they are listed (true/false can be typed too).
          <Space.Compact className="w-full">
            <AutoComplete
              value={value}
              allowClear
              className="w-full"
              style={MONOSPACE}
              placeholder="$found$"
              options={[...typedVariables.map((variable) => ({ value: referenceTo(variable.name) })), { value: 'true' }, { value: 'false' }]}
              notFoundContent={t('No true/false variables yet - use New')}
              filterOption={(input, option) => !input || String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
              onChange={(next: string) => set(next)}
              onKeyDown={(event) => {
                if (event.key !== 'F2') return;
                event.preventDefault();
                setPickerOpen(true);
              }}
            />
            <Tooltip title={t('Create a true/false variable')}>
              <Button icon={<PlusOutlined />} onClick={() => setNewTypedOpen(true)}>
                {t('New')}
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : isWindowVariableField ? (
          <div className="flex flex-col gap-1.5">
            <Space.Compact className="w-full">
              <AutoComplete
                value={value}
                allowClear
                className="w-full"
                style={MONOSPACE}
                placeholder={definition.picker === 'screenRegion' ? t('Whole screen') : '$window1$'}
                options={windowVariables.map((variable) => ({ value: referenceTo(variable.name) }))}
                notFoundContent={t('No window variables yet - use New')}
                onChange={(next: string) => set(next)}
              />
              <Tooltip title={t('Create a window variable from one of the windows open on the agent machine')}>
                <Button icon={<AppstoreOutlined />} onClick={() => setNewWindowOpen(true)}>
                  {t('New')}
                </Button>
              </Tooltip>
            </Space.Compact>
            {definition.picker === 'screenRegion' && <RegionSummary onMark={() => setCaptureOpen(true)} />}
          </div>
        ) : definition.picker === 'window' ? (
          <Space.Compact className="w-full">
            {input}
            <Tooltip title={t('Choose from the windows open on the agent machine (fills Title and Path)')}>
              <Button icon={<AppstoreOutlined />} onClick={() => setWindowPickerOpen(true)}>
                {t('Choose')}
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : definition.picker === 'desktopElement' ? (
          <Space.Compact className="w-full">
            {input}
            {/* Chosen before capturing: once the picker runs, every click picks an element. */}
            <Select<DesktopTechnology>
              value={desktopTechnology}
              onChange={applyCaptureTechnology}
              popupMatchSelectWidth={false}
              style={{ width: 104 }}
              aria-label={t('Technology')}
              optionLabelProp="short"
              options={DESKTOP_TECHNOLOGY_OPTIONS.map((option) => ({
                value: option.value,
                short: option.value === 'auto' ? option.label : option.value.toUpperCase(),
                label: (
                  <div className="flex flex-col" style={{ maxWidth: 320 }}>
                    <span>{option.label}</span>
                    <span style={{ color: palette.textSubtle, fontSize: 12, whiteSpace: 'normal' }}>{option.description}</span>
                  </div>
                ),
              }))}
            />
            <Tooltip title={t('Click the element on the desktop to capture how to find it')}>
              <Button icon={<AimOutlined />} onClick={() => setCaptureOpen(true)}>
                {t('Capture')}
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : definition.picker === 'webElement' ? (
          <Space.Compact className="w-full">
            {input}
            {extractCommandId ? (
              // Extract data: the selector matches every item; the wizard makes it from two clicked items.
              <Tooltip title={t('Click two items of the list in Chrome; the wizard finds all of them')}>
                <Button icon={<AimOutlined />} onClick={() => useExtractWizard.getState().open(extractCommandId)}>
                  {t('Wizard')}
                </Button>
              </Tooltip>
            ) : (
              <>
                {webTechnology !== undefined && (
                  // Chosen before capturing, as for desktop elements.
                  <Select<WebTechnology>
                    value={webTechnology}
                    onChange={applyCaptureTechnology}
                    popupMatchSelectWidth={false}
                    style={{ width: 104 }}
                    aria-label={t('Technology')}
                    optionLabelProp="short"
                    options={WEB_TECHNOLOGY_OPTIONS.map((option) => ({
                      value: option.value,
                      short: option.short,
                      label: (
                        <div className="flex flex-col" style={{ maxWidth: 320 }}>
                          <span>{option.label}</span>
                          <span style={{ color: palette.textSubtle, fontSize: 12, whiteSpace: 'normal' }}>{option.description}</span>
                        </div>
                      ),
                    }))}
                  />
                )}
                <Tooltip title={webTechnology === 'uia' ? t('Click the element in the browser window or its dialog') : t('Click the element in Chrome to capture its selector')}>
                  <Button icon={<AimOutlined />} onClick={() => setCaptureOpen(true)}>
                    {t('Capture')}
                  </Button>
                </Tooltip>
              </>
            )}
          </Space.Compact>
        ) : definition.picker === 'sapElement' ? (
          <Space.Compact className="w-full">
            {input}
            <Tooltip title={t('Click the field, button or table in an open SAP window to fill in its id')}>
              <Button icon={<AimOutlined />} onClick={() => setCaptureOpen(true)}>
                {t('Capture')}
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : definition.picker === 'screenImage' ? (
          <div className="flex flex-col gap-1.5">
            <Space.Compact className="w-full">
              {input}
              <Tooltip title={t('Drag a rectangle around the button, icon or logo on the agent\'s screen; its picture is kept with the task')}>
                <Button icon={<AimOutlined />} onClick={() => setCaptureOpen(true)}>
                  {t('Capture')}
                </Button>
              </Tooltip>
            </Space.Compact>
            <PicturePreview value={value} />
          </div>
        ) : definition.picker === 'webAnchor' || definition.picker === 'desktopAnchor' ? (
          <Space.Compact className="w-full">
            {input}
            <Tooltip title={t('Click a nearby element that does not change (a label, a heading) to use it as the anchor')}>
              <Button icon={<AimOutlined />} onClick={() => setCaptureOpen(true)}>
                {t('Capture')}
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : definition.picker === 'task' ? (
          <Space.Compact className="w-full">
            {input}
            <Button icon={<ThunderboltOutlined />} onClick={() => setTaskPickerOpen(true)}>
              {t('Choose task')}
            </Button>
          </Space.Compact>
        ) : definition.pathType ? (
          <div>
            <Space.Compact className="w-full">
              {input}
              <Tooltip title={
                  browsing
                    ? t('Choose in the Windows dialog that opened on the agent machine')
                    : definition.newFile
                      ? t('Choose the folder and file name to save to')
                      : definition.pathType === 'folder'
                        ? t('Choose a folder')
                        : t('Choose a file')
                }>
                <Button icon={<FolderOpenOutlined />} loading={browsing} onClick={() => void browse()}>
                  {t('Browse')}
                </Button>
              </Tooltip>
            </Space.Compact>
            {browsing && (
              <Button type="link" size="small" className="px-0" onClick={() => browseInPage()}>
                {t('The dialog is on the agent machine; browse its disk here instead')}
              </Button>
            )}
          </div>
        ) : (
          input
        );
      }
  }

  return (
    <>
      <div className="relative">
        {control}
        {completion.popup}
      </div>
      {acceptsVariables && (
        <VariablePickerModal
          open={pickerOpen}
          variables={variables}
          onPick={insertVariable}
          wholeOnly={definition.kind === 'identifier'}
          {...(variableType ? { type: variableType } : {})}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {variableType && (definition.kind === 'value' || typedIdentifier) && (
        <AddVariableModal
          open={newTypedOpen}
          existing={variables}
          keepSelection
          initialType={variableType}
          // A field naming a variable takes its name; a value field its reference.
          onAdded={(name) => set(definition.kind === 'identifier' ? name : referenceTo(name))}
          onClose={() => setNewTypedOpen(false)}
        />
      )}
      {definition.picker === 'task' && (
        <TaskPickerModal
          open={taskPickerOpen}
          excludeTaskId={currentTaskId}
          onPick={(_, reference) => set(reference)}
          onClose={() => setTaskPickerOpen(false)}
        />
      )}
      {isWindowVariableField && (
        <AddVariableModal
          open={newWindowOpen}
          existing={variables}
          lockedType="window"
          onAdded={(name) => set(referenceTo(name))}
          onClose={() => setNewWindowOpen(false)}
        />
      )}
      {definition.picker === 'window' && (
        <WindowPickerModal open={windowPickerOpen} onPick={applyWindowChoice} onClose={() => setWindowPickerOpen(false)} />
      )}
      {definition.picker === 'webElement' && (
        <ElementCaptureModal
          kind="web"
          open={captureOpen}
          window={captureWindow}
          browserUrl={captureBrowserUrl}
          technology={webTechnology}
          onPick={(element) => {
            const added = applyWebCapture(element, webTechnology);
            if (added && isBrowserUiElement(element)) message.info(t('Added {what} for {window}', { what: added, window: element.window.title || element.window.processName }));
          }}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'desktopElement' && (
        <ElementCaptureModal
          kind="desktop"
          open={captureOpen}
          window={captureWindow}
          technology={desktopTechnology}
          onPick={(element) => {
            const added = applyDesktopCapture(element, desktopTechnology);
            if (added) message.info(t('Added {what} for {window}', { what: added, window: element.window.title || element.window.processName }));
          }}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'webAnchor' && (
        <ElementCaptureModal
          kind="web"
          open={captureOpen}
          window={captureWindow}
          browserUrl={captureBrowserUrl}
          // A browser window element's anchor is in the same window.
          technology={webTechnology === 'uia' ? 'uia' : undefined}
          // Only the selector: the anchor is a reference point, not the element the command acts on.
          onPick={(element) => set(isBrowserUiElement(element) ? formatDesktopLocator({ by: element.by, target: element.target }) : element.selector)}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'desktopAnchor' && (
        <ElementCaptureModal
          kind="desktop"
          open={captureOpen}
          window={captureWindow}
          // The anchor is found with the command's technology.
          technology={desktopTechnology}
          onPick={(element) => set(formatDesktopLocator({ by: element.by, target: element.target }))}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'screenRegion' && (
        <ElementCaptureModal
          kind="region"
          open={captureOpen}
          window={captureWindow}
          onPick={(region) => {
            const added = applyRegionCapture(region);
            if (added) message.info(t('Added {what} for {window}', { what: added, window: region.window?.title || region.window?.processName }));
          }}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'sapElement' && (
        <ElementCaptureModal
          kind="region"
          sap
          open={captureOpen}
          onPick={(region) => {
            if (region.sapElement) {
              set(region.sapElement.id);
              message.info(`${region.sapElement.type}${region.sapElement.text ? ` "${region.sapElement.text}"` : ''}`);
            } else message.error(t('The agent did not find a SAP component there'));
          }}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'screenImage' && (
        <ElementCaptureModal
          kind="region"
          picture
          open={captureOpen}
          window={captureWindow}
          onPick={(region) => {
            if (region.imageId) set(region.imageId);
            else message.error(t('The agent did not send a picture of the area (update the agent)'));
          }}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.picker === 'screenPoint' && (
        <ElementCaptureModal
          kind="region"
          point
          open={captureOpen}
          window={captureWindow}
          onPick={(region) => {
            // The param and its partner: --x/--y, or --tox/--toy for the end of a drag.
            const names: [string, string] = definition.name === 'tox' ? ['tox', 'toy'] : ['x', 'y'];
            const added = applyPointCapture(region, names);
            if (added) message.info(t('Added {what} for {window}', { what: added, window: region.window?.title || region.window?.processName }));
          }}
          onClose={() => setCaptureOpen(false)}
        />
      )}
      {definition.pathType && (
        <PathBrowserModal
          open={browseOpen}
          pathType={definition.pathType}
          newFile={definition.newFile}
          initialPath={value}
          onPick={(path) => set(path)}
          onClose={() => setBrowseOpen(false)}
        />
      )}
    </>
  );
}
