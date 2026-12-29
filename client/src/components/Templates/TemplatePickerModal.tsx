import { useEffect, useState } from 'react';
import { App, Button, Modal } from 'antd';
import { AppstoreOutlined } from '@ant-design/icons';
import type { TaskTemplate } from '@botream/shared';
import { editorActions } from '@/components/Editor/editorActions';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { TemplateGallery } from './TemplateGallery';

interface TemplatePickerModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * The template gallery in the editor: the chosen template's commands go into the task in one undo
 * step (they replace an empty task and are added at the end otherwise).
 */
export function TemplatePickerModal({ open, onClose }: TemplatePickerModalProps) {
  const { message } = App.useApp();
  const commandCount = useEditorStore((state) => state.commands.length);
  const [selected, setSelected] = useState<TaskTemplate | null>(null);

  useEffect(() => {
    if (open) setSelected(null);
  }, [open]);

  const use = (template: TaskTemplate) => {
    const mode = useEditorStore.getState().commands.length === 0 ? 'replace' : 'append';
    const added = editorActions.insertGeneratedCode(template.dsl, mode);
    if (added === null) {
      message.error(t('The template could not be added'));
      return;
    }
    message.success(t('Template added: fill in the marked fields, then save · Ctrl+Z to undo'));
    onClose();
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={1040}
      destroyOnHidden
      title={
        <span className="flex items-center gap-2">
          <AppstoreOutlined style={{ color: palette.primary }} /> {t('Start from a template')}
        </span>
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <span style={{ color: palette.textMuted, fontSize: 13 }}>
            {commandCount > 0 ? t('The template is added after the current commands.') : t('Double-click a template to use it.')}
          </span>
          <span className="flex gap-2">
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button
              type="primary"
              disabled={!selected}
              onClick={() => selected && use(selected)}
            >
              {t('Use template')}
            </Button>
          </span>
        </div>
      }
    >
      <TemplateGallery selectedId={selected?.id ?? null} onSelect={setSelected} onUse={use} />
    </Modal>
  );
}
