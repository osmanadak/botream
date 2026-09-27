import { useEffect } from 'react';
import { Form, Input, Modal, Segmented, Select } from 'antd';
import {
  IDENTIFIER_PATTERN,
  VARIABLE_TYPES,
  type Command,
  type CommandParams,
  type DeclaredVariable,
  type OpenWindow,
  type VariableType,
} from '@task1/shared';
import { editorActions, newId } from '@/components/Editor/editorActions';
import { OpenWindowSelect } from './OpenWindowSelect';
import { nextNumberedName } from './variableNames';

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
  onClose: () => void;
}

/** Declaration params this dialog manages; any others (e.g. input --required) are kept when editing. */
const MANAGED_PARAMS = ['name', 'type', 'value', 'default', 'path', 'title', 'vault', 'credential'];

const KIND_HELP: Record<DeclarationKind, string> = {
  set: 'A variable used inside this task.',
  input: 'A value passed in when the task runs (or from runtask).',
  output: 'A value this task returns to its caller.',
};

/** Creates a variable by inserting the matching `set` / `input` / `output` command at the top of the task. */
export function AddVariableModal({ open, existing, lockedType, editing, onAdded, onClose }: AddVariableModalProps) {
  const [form] = Form.useForm<FormValues>();
  const kind = Form.useWatch('kind', form) ?? 'set';
  const watchedType = Form.useWatch('type', form);
  const type = watchedType ?? (editing ? undefined : (lockedType ?? 'string'));
  const declaration = editing?.declaration;
  const renameOnly = editing !== undefined && declaration === undefined;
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
    }
    // Only when the dialog opens; `existing` changes after every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form, lockedType, editing]);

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
    editorActions.addDeclaration({ id: newId(), type: values.kind, params }, { select: !lockedType });
    onAdded?.(name);
    onClose();
  };

  const isSet = kind === 'set';
  const valueLabel = kind === 'input' ? 'Default value' : 'Initial value';

  return (
    <Modal
      open={open}
      title={editing ? `Edit $${editing.variable.name}` : lockedType === 'window' ? 'New window variable' : 'Add variable'}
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
                    ? Promise.reject(new Error(`$${value.trim()} already exists`))
                    : Promise.resolve(),
              },
            ]}
          >
            <Input autoFocus={!lockedType} prefix="$" placeholder="orderId" style={{ fontFamily: "'Cascadia Code', Consolas, monospace" }} />
          </Form.Item>
          <Form.Item name="type" label="Type" className="w-40" hidden={renameOnly} rules={[{ required: typeRequired && !renameOnly }]}>
            <Select disabled={lockedType !== undefined} allowClear={!typeRequired} placeholder="Keep type" options={VARIABLE_TYPES.map((value) => ({ value, label: value }))} />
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
            <Form.Item name="vault" label="Vault" className="flex-1" rules={[{ required: true, message: 'Enter the vault name' }]}>
              <Input placeholder="Production" />
            </Form.Item>
            <Form.Item name="credential" label="Credential" className="flex-1" rules={[{ required: true, message: 'Enter the credential name' }]}>
              <Input placeholder="AdminLogin" />
            </Form.Item>
          </div>
        )}
        {!renameOnly && kind !== 'output' && !(isSet && (type === 'window' || type === 'credential')) && (
          <Form.Item name="value" label={valueLabel}>
            <Input placeholder={type === 'datetime' ? 'now' : type === 'boolean' ? 'true / false' : 'Optional'} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
