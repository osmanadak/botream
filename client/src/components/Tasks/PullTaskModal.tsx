import { useEffect, useState } from 'react';
import { Alert, App, Modal, Select, Table, Tag, type TableProps } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import type { DependencyMode, TaskDependencyDto, TaskDetailDto, TaskSummaryDto } from '@botream/shared';
import { useTaskDependencies, useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { t } from '@/i18n';
import { getErrorMessage } from '@/utils/apiError';

interface PullTaskModalProps {
  /** The task to pull with its dependencies; null closes the dialog. */
  task: Pick<TaskSummaryDto, 'id' | 'name'> | null;
  onClose: () => void;
  onPulled?: (task: TaskDetailDto) => void;
}

/** Already pulled by the user: nothing to do. Pulled by someone else: only a clone is possible. */
function defaultMode(dependency: TaskDependencyDto): DependencyMode {
  if (dependency.local?.kind === 'pull') return 'skip';
  return dependency.pulledBy ? 'clone' : 'pull';
}

/**
 * Pull (advanced): the tasks this one calls through runtask can be pulled to edit them too,
 * cloned to run them locally as they are, or skipped (local runs then use their public version).
 */
export function PullTaskModal({ task, onClose, onPulled }: PullTaskModalProps) {
  const { message } = App.useApp();
  const { pull } = useTaskMutations();
  const { data: dependencies, isFetching, isError, error } = useTaskDependencies(task?.id ?? 0, task !== null);
  const [modes, setModes] = useState<Record<number, DependencyMode>>({});

  useEffect(() => {
    if (dependencies) setModes(Object.fromEntries(dependencies.map((dependency) => [dependency.taskId, defaultMode(dependency)])));
  }, [dependencies]);

  const submit = async () => {
    if (!task) return;
    try {
      const request = { dependencies: Object.entries(modes).map(([taskId, mode]) => ({ taskId: Number(taskId), mode })) };
      const pulled = await pull.mutateAsync({ id: task.id, request });
      const extra = request.dependencies.filter((dependency) => dependency.mode !== 'skip').length;
      message.success(
        extra === 0
          ? t("'{name}' pulled", { name: task.name })
          : extra === 1
            ? t("'{name}' pulled with 1 dependency", { name: task.name })
            : t("'{name}' pulled with {count} dependencies", { name: task.name, count: extra }),
      );
      onClose();
      onPulled?.(pulled);
    } catch (err) {
      message.error(getErrorMessage(err, t('Pull failed')));
    }
  };

  const columns: TableProps<TaskDependencyDto>['columns'] = [
    {
      title: t('Task'),
      key: 'task',
      render: (_, dependency) => (
        <div className="leading-tight">
          <div style={{ fontWeight: 600, color: palette.textStrong }}>{dependency.name}</div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>
            {dependency.path !== dependency.name ? `${dependency.path} · ` : ''}
            {dependency.direct ? t('called directly') : t('called through another task')}
          </div>
        </div>
      ),
    },
    { title: t('Version'), key: 'version', width: 80, render: (_, dependency) => (dependency.versionNumber ? `v${dependency.versionNumber}` : '—') },
    {
      title: t('Status'),
      key: 'status',
      width: 170,
      render: (_, dependency) =>
        dependency.local?.kind === 'pull' ? (
          <Tag color="blue">{t('Pulled by you')}</Tag>
        ) : dependency.pulledBy ? (
          <Tag icon={<LockOutlined />} color="orange">
            {t('Pulled by {user}', { user: dependency.pulledBy })}
          </Tag>
        ) : dependency.local?.kind === 'clone' ? (
          <Tag>{t('Cloned v{version}', { version: dependency.local.baseVersionNumber })}</Tag>
        ) : (
          <span style={{ color: palette.textSubtle }}>{t('Available')}</span>
        ),
    },
    {
      title: t('Action'),
      key: 'mode',
      width: 130,
      render: (_, dependency) => (
        <Select<DependencyMode>
          size="small"
          className="w-full"
          value={modes[dependency.taskId] ?? defaultMode(dependency)}
          disabled={dependency.local?.kind === 'pull'}
          onChange={(mode) => setModes((current) => ({ ...current, [dependency.taskId]: mode }))}
          options={[
            { value: 'pull', label: t('Pull'), disabled: dependency.pulledBy !== null },
            { value: 'clone', label: t('Clone') },
            { value: 'skip', label: t('Skip') },
          ]}
        />
      ),
    },
  ];

  return (
    <Modal
      open={task !== null}
      title={t('Pull “{name}” with dependencies', { name: task?.name ?? '' })}
      okText={t('Pull')}
      onOk={() => void submit()}
      okButtonProps={{ disabled: isFetching || isError }}
      confirmLoading={pull.isPending}
      onCancel={onClose}
      width={720}
      destroyOnHidden
    >
      <p style={{ color: palette.textMuted, marginTop: 0 }}>
        {t('Pull a called task to change it too (it is locked for others), clone it to run your local copy as it is, or skip it: local runs then use its public version.')}
      </p>
      {isError && <Alert type="error" showIcon message={getErrorMessage(error)} className="mb-3" />}
      <Table<TaskDependencyDto>
        rowKey="taskId"
        size="small"
        columns={columns}
        dataSource={dependencies ?? []}
        loading={isFetching}
        pagination={false}
        scroll={{ y: 360 }}
        locale={{ emptyText: t('This task calls no other tasks') }}
      />
    </Modal>
  );
}
