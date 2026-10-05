import { useEffect } from 'react';
import { Form, Input, Modal, Segmented, Select } from 'antd';
import {
  checkTypedValue,
  humanizeIdentifier,
  IDENTIFIER_PATTERN,
  referenceTo,
  type Command,
  type CommandParams,
  type DeclaredVariable,
  type OpenWindow,
  type VariableType,
} from '@task1/shared';
import { editorActions, newId } from '@/components/Editor/editorActions';
import { useVaultCredentials, useVaults } from '@/hooks/useVaults';
import { OpenWindowSelect } from './OpenWindowSelect';
import { EDITABLE_TYPES, TypedValueInput } from './values/TypedValueInput';
import { nextNumberedName } from './variableNames';

/** Variable types by what they are for, with a short explanation in the type list. */
const TYPE_GROUPS: readonly { label: string; types: readonly { type: VariableType; description: string }[] }[] = [
  {
    label: 'Values',
    types: [
      { type: 'string', description: 'Text' },
      { type: 'number', description: 'Whole or decimal number' },
      { type: 'boolean', description: 'true or false' },
      { type: 'datetime', description: 'Date and time' },
    ],
  },
  {
    label: 'Collections',
    types: [
      { type: 'list', description: 'Ordered items' },
      { type: 'dictionary', description: 'Key → value pairs' },
      { type: 'record', description: 'One row of named fields' },
      { type: 'datatable', description: 'Rows and columns' },
    ],
  },
  {
    label: 'Automation',
    types: [
      { type: 'window', description: 'Desktop window (title / path)' },
      { type: 'browser', description: 'Browser page' },
      { type: 'file', description: 'File path' },
      { type: 'credential', description: 'Username / password from a vault' },
    ],
  },
];

const TYPE_OPTIONS = TYPE_GROUPS.map((group) => ({
  label: group.label,
  title: group.label,
  options: group.types.map(({ type, description }) => ({
    value: type,
    label: (
      <span className="flex items-baseline justify-between gap-3">
        <span>{humanizeIdentifier(type)}</span>
        <span style={{ color: '#98a2b3', fontSize: 12 }}>{description}</span>
      </span>
    ),
    // Shown in the closed select.
    display: humanizeIdentifier(type),
  })),
}));

/** Form.Item injects value/onChange. */
function ValueField({
  type,
  variables,
  value,
  onChange,
}: {
  type: VariableType;
  variables: readonly DeclaredVariable[];
  value?: string;
  onChange?: (value: string | undefined) => void;
}) {
  return <TypedValueInput type={type} value={value} onChange={(next) => onChange?.(next)} variables={variables} />;
}

type DeclarationKind = 'set' | 'input' | 'output';

interface FormValues {
  kind: DeclarationKind;
  name: string;
  /** Empty only when editing a `set` that re-assigns without a type. */
  type?: VariableType;
  value?: string;
  path?: string;
  title?: string;
  vault?: string;
  credential?: string;
}

interface AddVariableModalProps {
  open: boolean;
  existing: readonly DeclaredVariable[];
  /**
   * Creates a variable of this type only (no Input/Output choice), keeping the current block
   * selection; used by fields such as --window that create the variable they refer to.
   */
  lockedType?: VariableType;
  /**
   * Edits this variable instead of adding one. With its `set`/`input`/`output` declaration every
   * field can change; without (loop variables, command outputs) only the name. A new name is
   * applied everywhere the variable is used.
   */
  editing?: { variable: DeclaredVariable; declaration?: Command };
  onAdded?: (name: string) => void;
  /** The block selection stays (the variable is made for a field of the selected command). */
  keepSelection?: boolean;
  /** Name to start with (e.g. what was searched for). */
  initialName?: string;
  onClose: () => void;
}

/** Declaration params this dialog manages; any others (e.g. input --required) are kept when editing. */
const MANAGED_PARAMS = ['name', 'type', 'value', 'default', 'path', 'title', 'vault', 'credential'];

/** Under the value field: what is used when it stays empty. */
const VALUE_HELP: Partial<Record<VariableType | 'untyped', string>> = {
  string: 'Empty text when not set.',
  number: 'Numbers only; 0 when not set.',
  boolean: 'false when not set.',
  list: 'Starts empty when no item is added.',
  dictionary: 'Starts empty when no key is added.',
  record: 'Starts empty when no field is added.',
  datatable: 'Columns with a type each, and optional starting rows.',
};

const KIND_HELP: Record<DeclarationKind, string> = {
  set: 'A variable used inside this task.',
  input: 'A value passed in when the task runs (or from runtask).',
  output: 'A value this task returns to its caller.',
};

/** Creates a variable by inserting the matching `set` / `input` / `output` command at the top of the task. */
export function AddVariableModal({ open, existing, lockedType, editing, onAdded, keepSelection = false, initialName, onClose }: AddVariableModalProps) {
  const [form] = Form.useForm<FormValues>();
  const kind = Form.useWatch('kind', form) ?? 'set';
  const watchedType = Form.useWatch('type', form);
  const type = watchedType ?? (editing ? undefined : (lockedType ?? 'string'));
  const declaration = editing?.declaration;
  const renameOnly = editing !== undefined && declaration === undefined;
  // Credential variables: the vaults the user may use and the credentials of the chosen one.
  const { data: vaults } = useVaults(open && type === 'credential');
  const chosenVault = Form.useWatch('vault', form);
  const { data: vaultCredentials } = useVaultCredentials(vaults?.find((vault) => vault.name.toLowerCase() === chosenVault?.trim().toLowerCase())?.id);
  // A `set` that only re-assigns has no type; editing it must not force one.
  const typeRequired = !declaration || declaration.params.type !== undefined;

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (editing) {
      const params = declaration?.params ?? {};
      form.setFieldsValue({
        kind: (declaration?.type as DeclarationKind | undefined) ?? 'set',
        name: editing.variable.name,
        type: params.type as VariableType | undefined,
        value: declaration?.type === 'input' ? params.default : params.value,
        path: params.path,
        title: params.title,
        vault: params.vault,
        credential: params.credential,
      });
    } else if (lockedType === 'window') {
      form.setFieldValue('name', nextNumberedName('window', existing));
    } else if (initialName) {
      form.setFieldValue('name', initialName);
    }
    // Only when the dialog opens; `existing` changes after every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form, lockedType, editing, initialName]);

  /** Fills path and title from an open window; both stay editable (e.g. to add wildcards). */
  const pickWindow = (window: OpenWindow) => {
    form.setFieldsValue({ path: window.path ?? undefined, title: window.title });
    if (!form.getFieldValue('name')) form.setFieldValue('name', nextNumberedName('window', existing));
  };

  const submit = (values: FormValues) => {
    const name = values.name.trim();
    if (editing && !declaration) {
      editorActions.editVariable(editing.variable.name, name);
      onClose();
      return;
    }
    const params: CommandParams = { name, ...(values.type ? { type: values.type } : {}) };
    const optional = (key: keyof FormValues, param: string) => {
      const value = values[key]?.toString().trim();
      if (value) params[param] = value;
    };
    if (values.kind === 'set') {
      if (values.type === 'window') {
        optional('path', 'path');
        optional('title', 'title');
      } else if (values.type === 'credential') {
        optional('vault', 'vault');
        optional('credential', 'credential');
      } else {
        optional('value', 'value');
      }
    } else if (values.kind === 'input') {
      optional('value', 'default');
    }
    if (editing && declaration) {
      const kept = Object.fromEntries(Object.entries(declaration.params).filter(([key]) => !MANAGED_PARAMS.includes(key)));
      editorActions.editVariable(editing.variable.name, name, { id: declaration.id, params: { ...params, ...kept } });
      onClose();
      return;
    }
    editorActions.addDeclaration({ id: newId(), type: values.kind, params }, { select: !lockedType && !keepSelection });
    onAdded?.(name);
    onClose();
  };

  const isSet = kind === 'set';
  const valueLabel = kind === 'input' ? 'Default value' : 'Initial value';

  return (
    <Modal
      open={open}
      title={editing ? `Edit ${referenceTo(editing.variable.name)}` : lockedType === 'window' ? 'New window variable' : 'Add variable'}
      width={560}
      okText={editing ? 'Save' : 'Add'}
      onOk={() => form.submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={submit}
        initialValues={{ kind: 'set', type: lockedType ?? 'string' }}
        className="pt-2"
      >
        <Form.Item name="kind" help={KIND_HELP[kind]} className="mb-5" hidden={lockedType !== undefined || editing !== undefined}>
          <Segmented<DeclarationKind>
            block
            options={[
              { value: 'set', label: 'Variable' },
              { value: 'input', label: 'Input' },
              { value: 'output', label: 'Output' },
            ]}
          />
        </Form.Item>
        {!renameOnly && isSet && type === 'window' && (
          <Form.Item label="Window" extra="Choose one of the windows open on the agent machine; path and title are filled in from it.">
            <OpenWindowSelect onPick={pickWindow} />
          </Form.Item>
        )}
        <div className="flex gap-3">
          <Form.Item
            name="name"
            label="Name"
            className="flex-1"
            extra={editing ? 'A new name is applied everywhere the variable is used.' : undefined}
            rules={[
              { required: true, message: 'Enter a name' },
              { pattern: IDENTIFIER_PATTERN, message: 'Letters, digits and _ only; cannot start with a digit' },
              {
                validator: (_, value: string | undefined) =>
                  value &&
                  value.trim().toLowerCase() !== editing?.variable.name.toLowerCase() &&
                  existing.some((variable) => variable.name.toLowerCase() === value.trim().toLowerCase())
                    ? Promise.reject(new Error(`${referenceTo(value.trim())} already exists`))
                    : Promise.resolve(),
              },
            ]}
          >
            <Input
              autoFocus={!lockedType}
              prefix="$"
              suffix="$"
              placeholder="orderId"
              style={{ fontFamily: "'Cascadia Code', Consolas, monospace" }}
            />
          </Form.Item>
          <Form.Item name="type" label="Type" className="w-48" hidden={renameOnly} rules={[{ required: typeRequired && !renameOnly }]}>
            <Select
              disabled={lockedType !== undefined}
              allowClear={!typeRequired}
              placeholder="Keep type"
              options={TYPE_OPTIONS}
              optionLabelProp="display"
              popupMatchSelectWidth={320}
              // Values are written differently per type (42, true, ["a"], …): start over.
              onChange={() => form.setFieldValue('value', undefined)}
            />
          </Form.Item>
        </div>
        {!renameOnly && isSet && type === 'window' && (
          <>
            <Form.Item
              name="title"
              label="Window title"
              extra="Wildcards allowed, e.g. *Notepad* matches whatever document is open"
              rules={[
                {
                  validator: () =>
                    form.getFieldValue('title')?.trim() || form.getFieldValue('path')?.trim()
                      ? Promise.resolve()
                      : Promise.reject(new Error('Choose a window, or enter a title or path')),
                },
              ]}
            >
              <Input placeholder="*Notepad*" />
            </Form.Item>
            <Form.Item name="path" label="Application path" extra="Wildcards allowed, e.g. C:\Program Files\*\EXCEL.EXE">
              <Input placeholder="C:\Windows\notepad.exe" />
            </Form.Item>
          </>
        )}
        {!renameOnly && isSet && type === 'credential' && (
          <div className="flex gap-3">
            <Form.Item name="vault" label="Vault" className="flex-1" rules={[{ required: true, message: 'Choose the vault' }]}>
              <Select
                showSearch
                placeholder={vaults === undefined ? 'Loading vaults…' : vaults.length === 0 ? 'No vaults yet' : 'Choose a vault'}
                options={(vaults ?? []).map((vault) => ({ value: vault.name, label: vault.name }))}
                optionFilterProp="value"
                notFoundContent="No vault with that name"
                onChange={() => form.setFieldValue('credential', undefined)}
              />
            </Form.Item>
            <Form.Item name="credential" label="Credential" className="flex-1" rules={[{ required: true, message: 'Choose the credential' }]}>
              <Select
                showSearch
                placeholder={!chosenVault ? 'Choose the vault first' : vaultCredentials === undefined ? 'Loading…' : vaultCredentials.length === 0 ? 'The vault is empty' : 'Choose a credential'}
                disabled={!chosenVault}
                options={(vaultCredentials ?? []).map((credential) => ({
                  value: credential.name,
                  label: credential.username ? `${credential.name} (${credential.username})` : credential.name,
                }))}
                optionFilterProp="label"
                notFoundContent="No credential with that name"
              />
            </Form.Item>
          </div>
        )}
        {!renameOnly && kind !== 'output' && !(isSet && (type === 'window' || type === 'credential')) && (
          <Form.Item
            // Remounted per type, so an editor never shows the previous type's value.
            key={type ?? 'untyped'}
            name="value"
            label={valueLabel}
            extra={VALUE_HELP[type ?? 'untyped']}
            rules={[
              {
                validator: (_, value: string | undefined) => {
                  const problem = value === undefined ? null : checkTypedValue(type, value);
                  return problem ? Promise.reject(new Error(problem)) : Promise.resolve();
                },
              },
            ]}
          >
            {type && EDITABLE_TYPES.includes(type) ? (
              <ValueField type={type} variables={existing} />
            ) : (
              <Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} placeholder={type === 'string' || !type ? 'Optional; may contain $variables$' : 'Optional'} />
            )}
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
