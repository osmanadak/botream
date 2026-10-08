import { useEffect, useState } from 'react';
import { Input, Modal } from 'antd';
import { t } from '@/i18n';
import { getErrorMessage } from '@/utils/apiError';

export interface NameDialogConfig {
  title: string;
  okText: string;
  initialValue?: string;
  onSubmit: (name: string) => Promise<void>;
}

interface NameDialogProps {
  config: NameDialogConfig | null;
  onClose: () => void;
}

/** Modal asking for a single name; stays open and shows the server error when saving fails. */
export function NameDialog({ config, onClose }: NameDialogProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(config?.initialValue ?? '');
    setError(null);
  }, [config]);

  const submit = async () => {
    if (!config) return;
    const name = value.trim();
    if (!name) return setError(t('Name is required'));
    setSaving(true);
    try {
      await config.onSubmit(name);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={config !== null}
      title={config?.title}
      okText={config?.okText}
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={saving}
      destroyOnHidden
      width={400}
    >
      <Input
        autoFocus
        className="mt-2"
        value={value}
        placeholder={t('Name')}
        status={error ? 'error' : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onPressEnter={() => void submit()}
      />
      {error && <div style={{ color: '#dc2626', fontSize: 13, marginTop: 6 }}>{error}</div>}
    </Modal>
  );
}
