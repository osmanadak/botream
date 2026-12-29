import { useEffect, useMemo, useState } from 'react';
import { Empty, Input, Modal, Skeleton } from 'antd';
import { FolderOutlined, SearchOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { taskReferenceFor, type TaskSummaryDto } from '@botream/shared';
import { useFolders, useTaskList } from '@/hooks/useTasks';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

interface TaskPickerModalProps {
  open: boolean;
  /** The task being edited; it cannot call itself. */
  excludeTaskId: number | null;
  /** `reference` is what runtask --name needs: the name, or the folder path when the name is not unique. */
  onPick: (task: TaskSummaryDto, reference: string) => void;
  onClose: () => void;
}

/** Searchable list of tasks, used by `runtask` to choose the task to call. */
export function TaskPickerModal({ open, excludeTaskId, onPick, onClose }: TaskPickerModalProps) {
  const [query, setQuery] = useState('');
  const { data: tasks, isPending } = useTaskList({});
  const { data: folders = [] } = useFolders();

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const folderPath = useMemo(() => {
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    return (id: number | null): string => {
      const names: string[] = [];
      for (let current = id === null ? undefined : byId.get(id); current; current = current.parentFolderId === null ? undefined : byId.get(current.parentFolderId)) {
        names.unshift(current.name);
      }
      return names.join(' / ');
    };
  }, [folders]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (tasks ?? [])
      .filter((task) => task.id !== excludeTaskId)
      .filter((task) => !needle || task.name.toLowerCase().includes(needle) || task.description?.toLowerCase().includes(needle));
  }, [tasks, query, excludeTaskId]);

  return (
    <Modal open={open} title={t('Choose a task to run')} footer={null} onCancel={onClose} width={520} destroyOnHidden>
      <Input
        autoFocus
        allowClear
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
        placeholder={t('Search tasks')}
      />
      <div className="mt-3 max-h-96 overflow-auto">
        {isPending && <Skeleton active />}
        {!isPending && visible.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No tasks found')} />}
        {visible.map((task) => (
          <button
            key={task.id}
            type="button"
            onClick={() => {
              onPick(task, taskReferenceFor(task, tasks ?? [], folders));
              onClose();
            }}
            className="flex w-full cursor-pointer items-start gap-3 rounded-lg border-0 bg-transparent px-3 py-2.5 text-left hover:bg-gray-100"
          >
            <ThunderboltOutlined style={{ color: palette.primary, marginTop: 3 }} />
            <span className="min-w-0 flex-1">
              <span className="block" style={{ fontWeight: 600, color: palette.textStrong }}>
                {task.name}
              </span>
              <span className="block truncate" style={{ color: palette.textMuted, fontSize: 13 }}>
                {task.description || t('No description')}
              </span>
            </span>
            {task.folderId !== null && (
              <span className="shrink-0" style={{ color: palette.textSubtle, fontSize: 12 }}>
                <FolderOutlined /> {folderPath(task.folderId)}
              </span>
            )}
          </button>
        ))}
      </div>
    </Modal>
  );
}
