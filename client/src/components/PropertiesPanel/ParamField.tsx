import { useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { AutoComplete, Button, Input, Select, Space, Tooltip } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import { humanizeIdentifier, type DeclaredVariable, type ParamDefinition } from '@task1/shared';
import { palette } from '@/theme/themeConfig';
import { PathBrowserModal } from './PathBrowserModal';
import { VariablePickerModal } from './VariablePickerModal';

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
};

export function paramLabel(name: string): string {
  return LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
}

/** Params that usually hold longer text get a multi-line input. */
const MULTILINE = new Set(['message', 'text', 'body', 'script', 'query', 'content', 'arguments']);

const PLACEHOLDERS: Partial<Record<ParamDefinition['kind'], string>> = {
  identifier: 'variableName',
  variable: '$variable',
  expression: '$value > 10',
};

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 13 };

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
  const selection = useRef<{ start: number; end: number } | null>(null);
  const set = (next: string | undefined) => onChange(next === undefined || next === '' ? undefined : next);

  const placeholder = definition.default !== undefined ? `Default: ${definition.default}` : PLACEHOLDERS[definition.kind];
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

  const insertVariable = (variable: DeclaredVariable) => {
    if (definition.kind === 'identifier') return set(variable.name);
    const reference = `$${variable.name}`;
    if (definition.kind === 'variable' || definition.kind === 'boolean' || definition.kind === 'number') return set(reference);
    const current = value ?? '';
    const { start, end } = selection.current ?? { start: current.length, end: current.length };
    set(current.slice(0, start) + reference + current.slice(end));
  };

  const variableButton = acceptsVariables ? (
    <Tooltip title="Insert variable (F2)">
      <button
        type="button"
        aria-label="Insert variable"
        onClick={() => setPickerOpen(true)}
        className="cursor-pointer rounded border-0 bg-transparent px-1 hover:bg-gray-100"
        style={{ color: palette.textSubtle, fontFamily: MONOSPACE.fontFamily, fontSize: 12 }}
      >
        $
      </button>
    </Tooltip>
  ) : null;

  const textProps = {
    value,
    placeholder,
    onKeyDown: handleKeyDown,
    onSelect: rememberSelection,
    onChange: (event: { target: { value: string } }) => set(event.target.value),
  };

  let control;
  switch (definition.kind) {
    case 'enum':
      control = (
        <Select
          value={value}
          allowClear={!definition.required}
          placeholder={placeholder ?? 'Select…'}
          options={definition.values?.map((option) => ({ value: option, label: humanizeIdentifier(option) }))}
          onChange={(next: string | undefined) => set(next)}
        />
      );
      break;
    case 'boolean':
      control = (
        <AutoComplete
          value={value}
          allowClear
          placeholder={placeholder ?? 'true / false / $variable'}
          options={[
            { value: 'true', label: 'Yes (true)' },
            { value: 'false', label: 'No (false)' },
          ]}
          onChange={(next: string) => set(next)}
          onKeyDown={(event) => {
            // The whole value is replaced, so the cursor position does not matter here.
            if (event.key !== 'F2') return;
            event.preventDefault();
            setPickerOpen(true);
          }}
        />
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
      if (MULTILINE.has(definition.name)) {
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
        control = definition.pathType ? (
          <Space.Compact className="w-full">
            {input}
            <Tooltip title={`Choose a ${definition.pathType}`}>
              <Button icon={<FolderOpenOutlined />} onClick={() => setBrowseOpen(true)}>
                Browse
              </Button>
            </Tooltip>
          </Space.Compact>
        ) : (
          input
        );
      }
  }

  return (
    <>
      {control}
      {acceptsVariables && (
        <VariablePickerModal
          open={pickerOpen}
          variables={variables}
          onPick={insertVariable}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {definition.pathType && (
        <PathBrowserModal
          open={browseOpen}
          pathType={definition.pathType}
          initialPath={value}
          onPick={(path) => set(path)}
          onClose={() => setBrowseOpen(false)}
        />
      )}
    </>
  );
}
