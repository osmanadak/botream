import { useEffect } from 'react';
import { Form, Input, Modal, Segmented, Select } from 'antd';
import {
  IDENTIFIER_PATTERN,
  VARIABLE_TYPES,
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
  type: VariableType;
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
  onAdded?: (name: string) => void;
  onClose: () => void;
}

const KIND_HELP: Record<DeclarationKind, string> = {
  set: 'A variable used inside this task.',
  input: 'A value passed in when the task runs (or from runtask).',
  output: 'A value this task returns to its caller.',
};

/** Creates a variable by inserting the matching `set` / `input` / `output` command at the top of the task. */
export function AddVariableModal({ open, existing, lockedType, onAdded, onClose }: AddVariableModalProps) {
  const [form] = Form.useForm<FormValues>();
  const kind = Form.useWatch('kind', form) ?? 'set';
  const type = Form.useWatch('type', form) ?? lockedType ?? 'string';

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (lockedType === 'window') form.setFieldValue('name', nextNumberedName('window', existing));
    // Only when the dialog opens; `existing` changes after every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form, lockedType]);

  /** Fills path and title from an open window; both stay editable (e.g. to add wildcards). */
  const pickWindow = (window: OpenWindow) => {
    form.setFieldsValue({ path: window.path ?? undefined, title: window.title });
    if (!form.getFieldValue('name')) form.setFieldValue('name', nextNumberedName('window', existing));
  };

  const submit = (values: FormValues) => {
    const name = values.name.trim();
    const params: CommandParams = { name, type: values.type };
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
    editorActions.addDeclaration({ id: newId(), type: values.kind, params }, { select: !lockedType });
    onAdded?.(name);
    onClose();
  };

  const isSet = kind === 'set';
  const valueLabel = kind === 'input' ? 'Default value' : 'Initial value';

  return (
    <Modal
      open={open}
      title={lockedType === 'window' ? 'New window variable' : 'Add variable'}
      okText="Add"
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
        <Form.Item name="kind" help={KIND_HELP[kind]} className="mb-5" hidden={lockedType !== undefined}>
          <Segmented<DeclarationKind>
            block
            options={[
              { value: 'set', label: 'Variable' },
              { value: 'input', label: 'Input' },
              { value: 'output', label: 'Output' },
            ]}
          />
        </Form.Item>
        {isSet && type === 'window' && (
          <Form.Item label="Window" extra="Choose one of the windows open on the agent machine; path and title are filled in from it.">
            <OpenWindowSelect onPick={pickWindow} />
          </Form.Item>
        )}
        <div className="flex gap-3">
          <Form.Item
            name="name"
            label="Name"
            className="flex-1"
            rules={[
              { required: true, message: 'Enter a name' },
              { pattern: IDENTIFIER_PATTERN, message: 'Letters, digits and _ only; cannot start with a digit' },
              {
                validator: (_, value: string | undefined) =>
                  value && existing.some((variable) => variable.name.toLowerCase() === value.trim().toLowerCase())
                    ? Promise.reject(new Error(`$${value.trim()} already exists`))
                    : Promise.resolve(),
              },
            ]}
          >
            <Input autoFocus={!lockedType} prefix="$" placeholder="orderId" style={{ fontFamily: "'Cascadia Code', Consolas, monospace" }} />
          </Form.Item>
          <Form.Item name="type" label="Type" className="w-40" rules={[{ required: true }]}>
            <Select disabled={lockedType !== undefined} options={VARIABLE_TYPES.map((value) => ({ value, label: value }))} />
          </Form.Item>
        </div>
        {isSet && type === 'window' && (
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
        {isSet && type === 'credential' && (
          <div className="flex gap-3">
            <Form.Item name="vault" label="Vault" className="flex-1" rules={[{ required: true, message: 'Enter the vault name' }]}>
              <Input placeholder="Production" />
            </Form.Item>
            <Form.Item name="credential" label="Credential" className="flex-1" rules={[{ required: true, message: 'Enter the credential name' }]}>
              <Input placeholder="AdminLogin" />
            </Form.Item>
          </div>
        )}
        {kind !== 'output' && !(isSet && (type === 'window' || type === 'credential')) && (
          <Form.Item name="value" label={valueLabel}>
            <Input placeholder={type === 'datetime' ? 'now' : type === 'boolean' ? 'true / false' : 'Optional'} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
