import { useState, type ReactNode } from 'react';
import { App, type MenuProps } from 'antd';
import {
  CloudDownloadOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  ApartmentOutlined,
  RollbackOutlined,
  SyncOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import type { TaskDetailDto, TaskSummaryDto } from '@botream/shared';
import { useTaskMutations } from '@/hooks/useTasks';
import { useAuthStore } from '@/store/authStore';
import { t } from '@/i18n';
import { getErrorMessage } from '@/utils/apiError';
import { PullTaskModal } from './PullTaskModal';
import { PushTaskModal } from './PushTaskModal';

type Task = Pick<TaskSummaryDto, 'id' | 'name' | 'versionNumber' | 'pulledBy' | 'local'>;

export interface WorkspaceActionCallbacks {
  /** After a pull (also with dependencies) or a clone: the task is in the local workspace. */
  onLocal?: (task: TaskDetailDto) => void;
  /** After a push. */
  onPushed?: (task: TaskDetailDto) => void;
  /** After a cancelled pull, a removed clone or a released lock: the local copy is gone. */
  onLocalGone?: (task: Task, deleted: boolean) => void;
}

/** What the user can do with a task in the public/local workspaces, with its confirmations and dialogs. */
export function useWorkspaceActions(callbacks: WorkspaceActionCallbacks = {}) {
  const { message, modal } = App.useApp();
  const mutations = useTaskMutations();
  const canReleaseLocks = useAuthStore((state) => state.can('tasks.releaseLocks'));
  const me = useAuthStore((state) => state.user?.username);
  const [pushing, setPushing] = useState<Task | null>(null);
  const [pullingAdvanced, setPullingAdvanced] = useState<Task | null>(null);

  const fail = (error: unknown) => message.error(getErrorMessage(error));

  const pull = async (task: Task) => {
    try {
      const pulled = await mutations.pull.mutateAsync({ id: task.id });
      message.success(t("'{name}' pulled to your local workspace", { name: task.name }));
      callbacks.onLocal?.(pulled);
    } catch (error) {
      fail(error);
    }
  };

  const clone = async (task: Task) => {
    try {
      const cloned = await mutations.clone.mutateAsync(task.id);
      message.success(
        t("Version {version} of '{name}' cloned to your local workspace (read-only)", {
          version: cloned.local?.baseVersionNumber ?? cloned.versionNumber,
          name: task.name,
        }),
      );
      callbacks.onLocal?.(cloned);
    } catch (error) {
      fail(error);
    }
  };

  const cancelPull = (task: Task) => {
    const neverPushed = task.versionNumber === null;
    modal.confirm({
      title: neverPushed ? t('Delete “{name}”?', { name: task.name }) : t('Cancel the pull of “{name}”?', { name: task.name }),
      content: neverPushed
        ? t('This task was never pushed: it exists only in your local workspace and will be deleted.')
        : task.local?.modified
          ? t('Your local changes are discarded and the task is unlocked for others.')
          : t('The task is unlocked for others.'),
      okText: neverPushed ? t('Delete') : t('Cancel pull'),
      okButtonProps: { danger: true },
      cancelText: t('Keep'),
      onOk: async () => {
        try {
          await mutations.cancelPull.mutateAsync(task.id);
          message.success(neverPushed ? t('Task deleted') : t('Pull cancelled'));
          callbacks.onLocalGone?.(task, neverPushed);
        } catch (error) {
          fail(error);
        }
      },
    });
  };

  const removeClone = async (task: Task) => {
    try {
      await mutations.removeClone.mutateAsync(task.id);
      message.success(t('Clone removed from your local workspace'));
      callbacks.onLocalGone?.(task, false);
    } catch (error) {
      fail(error);
    }
  };

  const releaseLock = (task: Task) =>
    modal.confirm({
      title: t('Release the lock on “{name}”?', { name: task.name }),
      content: task.pulledBy
        ? t('{user} loses the local changes they have not pushed. The task can then be pulled by anyone.', { user: task.pulledBy })
        : t('The user loses the local changes they have not pushed. The task can then be pulled by anyone.'),
      okText: t('Release lock'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await mutations.releaseLock.mutateAsync(task.id);
          message.success(t('Lock released'));
        } catch (error) {
          fail(error);
        }
      },
    });

  const pulledByMe = (task: Task) => task.local?.kind === 'pull';
  const lockedByOther = (task: Task) => task.pulledBy !== null && !pulledByMe(task);
  const lockReason = (task: Task) => (lockedByOther(task) ? t('Pulled by {user}', { user: task.pulledBy }) : undefined);

  /** Menu entries for the task in a workspace view. */
  const menuItems = (task: Task, workspace: 'public' | 'local'): NonNullable<MenuProps['items']> => {
    const items: NonNullable<MenuProps['items']> = [];
    if (pulledByMe(task)) {
      const nothingToPush = task.versionNumber !== null && !task.local?.modified;
      items.push(
        { key: 'push', icon: <CloudUploadOutlined />, label: nothingToPush ? t('Push (no changes)') : t('Push…'), disabled: nothingToPush, onClick: () => setPushing(task) },
        { key: 'cancel-pull', icon: <RollbackOutlined />, label: task.versionNumber === null ? t('Delete (never pushed)') : t('Cancel pull'), danger: true, onClick: () => cancelPull(task) },
      );
    } else if (task.versionNumber !== null) {
      items.push(
        { key: 'pull', icon: <CloudDownloadOutlined />, label: lockReason(task) ? t('Pull ({reason})', { reason: lockReason(task) }) : t('Pull'), disabled: lockedByOther(task), onClick: () => void pull(task) },
        { key: 'pull-advanced', icon: <ApartmentOutlined />, label: t('Pull with dependencies…'), disabled: lockedByOther(task), onClick: () => setPullingAdvanced(task) },
      );
      if (task.local?.kind === 'clone') {
        const outdated = task.local.baseVersionNumber !== task.versionNumber;
        items.push(
          { key: 'clone', icon: <SyncOutlined />, label: outdated ? t('Update clone to v{version}', { version: task.versionNumber }) : t('Clone is up to date'), disabled: !outdated, onClick: () => void clone(task) },
          { key: 'remove-clone', icon: <DeleteOutlined />, label: t('Remove clone'), onClick: () => void removeClone(task) },
        );
      } else {
        items.push({ key: 'clone', icon: <CopyOutlined />, label: t('Clone (read-only copy)'), onClick: () => void clone(task) });
      }
    }
    if (workspace === 'public' && canReleaseLocks && lockedByOther(task) && task.versionNumber !== null) {
      items.push({ type: 'divider' }, { key: 'release', icon: <UnlockOutlined />, label: t('Release lock of {user}', { user: task.pulledBy }), danger: true, onClick: () => releaseLock(task) });
    }
    return items;
  };

  const dialogs: ReactNode = (
    <>
      <PushTaskModal task={pushing} onClose={() => setPushing(null)} onPushed={callbacks.onPushed} />
      <PullTaskModal task={pullingAdvanced} onClose={() => setPullingAdvanced(null)} onPulled={callbacks.onLocal} />
    </>
  );

  return { pull, clone, cancelPull, removeClone, releaseLock, push: setPushing, pullWithDependencies: setPullingAdvanced, menuItems, dialogs, me };
}
