import { App, Button, Drawer, Empty, Skeleton, Tag } from 'antd';
import { HistoryOutlined } from '@ant-design/icons';
import { useTaskVersions } from '@/hooks/useTasks';
import { taskService } from '@/services/taskService';
import { selectIsDirty, useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

interface VersionHistoryDrawerProps {
  taskId: number;
  open: boolean;
  onClose: () => void;
}

export function VersionHistoryDrawer({ taskId, open, onClose }: VersionHistoryDrawerProps) {
  const { modal, message } = App.useApp();
  const { data: versions, isPending } = useTaskVersions(taskId, open);
  const currentVersion = useEditorStore((state) => state.baseVersionNumber);

  const restore = async (versionNumber: number) => {
    const apply = async () => {
      try {
        const version = await taskService.getVersion(taskId, versionNumber);
        useEditorStore.getState().setCommands(version.commands, null);
        message.success(`Version ${versionNumber} loaded. Save to make it the current version.`);
        onClose();
      } catch (error) {
        message.error(getErrorMessage(error));
      }
    };
    if (selectIsDirty(useEditorStore.getState())) {
      modal.confirm({
        title: 'Discard unsaved changes?',
        content: `Loading version ${versionNumber} replaces what is in the editor now.`,
        okText: 'Load version',
        onOk: apply,
      });
    } else {
      await apply();
    }
  };

  return (
    <Drawer title="Version history" open={open} onClose={onClose} width={420}>
      {isPending && <Skeleton active />}
      {versions?.length === 0 && <Empty description="No saved versions yet" />}
      <ol className="m-0 list-none p-0">
        {versions?.map((version) => (
          <li
            key={version.versionNumber}
            className="mb-2 flex items-start gap-3 rounded-lg p-3"
            style={{ border: `1px solid ${palette.border}` }}
          >
            <HistoryOutlined style={{ color: palette.textSubtle, marginTop: 4 }} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span style={{ fontWeight: 600, color: palette.textStrong }}>Version {version.versionNumber}</span>
                {version.versionNumber === currentVersion && <Tag color="blue">Current</Tag>}
              </div>
              {version.notes && <div style={{ color: palette.text, marginTop: 2 }}>{version.notes}</div>}
              <div style={{ color: palette.textSubtle, fontSize: 12, marginTop: 4 }} title={formatDateTime(version.createdAt)}>
                {version.createdBy} · {formatRelativeTime(version.createdAt)}
              </div>
            </div>
            {version.versionNumber !== currentVersion && (
              <Button size="small" onClick={() => void restore(version.versionNumber)}>
                Load
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Drawer>
  );
}
