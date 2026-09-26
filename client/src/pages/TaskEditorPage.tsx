import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { App, Button, Result, Spin } from 'antd';
import { validateCommands } from '@task1/shared';
import { EditorToolbar } from '@/components/Editor/EditorToolbar';
import { ExecutionOverlay } from '@/components/Execution/ExecutionOverlay';
import { RunTaskModal } from '@/components/Execution/RunTaskModal';
import { IdeLayout } from '@/components/Editor/IdeLayout';
import { VersionHistoryDrawer } from '@/components/Editor/VersionHistoryDrawer';
import { useTask, useTaskMutations } from '@/hooks/useTasks';
import { selectIsDirty, useEditorStore } from '@/store/editorStore';
import { getErrorMessage, toApiError } from '@/utils/apiError';

export default function TaskEditorPage() {
  const taskId = Number(useParams().id);
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { data: task, isPending, isError, error } = useTask(taskId);
  const { saveVersion } = useTaskMutations();
  const loadedTaskId = useEditorStore((state) => state.taskId);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const closeExecution = useCallback(() => setExecutionId(null), []);

  useEffect(() => {
    if (task && task.id !== useEditorStore.getState().taskId) useEditorStore.getState().load(task);
  }, [task]);

  // Leave the editor in a clean state for the next task.
  useEffect(() => () => useEditorStore.setState({ taskId: null, selectedId: null, selectedIds: [], mode: 'blocks' }), []);

  // Warn before closing the browser tab with unsaved changes.
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (selectIsDirty(useEditorStore.getState())) event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  const save = useCallback(
    async (notes: string | null) => {
      const { commands, baseVersionNumber } = useEditorStore.getState();
      try {
        const saved = await saveVersion.mutateAsync({ id: taskId, request: { commands, notes, baseVersionNumber } });
        useEditorStore.getState().markSaved(saved);
        message.success(`Saved as version ${saved.versionNumber}`);
      } catch (err) {
        const apiError = toApiError(err);
        if (apiError?.statusCode === 409) {
          modal.warning({ title: 'Task changed elsewhere', content: apiError.message });
        } else {
          message.error(getErrorMessage(err, 'Save failed'));
        }
      }
    },
    [taskId, saveVersion, message, modal],
  );

  // Ctrl+S / Cmd+S saves when possible.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        const state = useEditorStore.getState();
        if (!selectIsDirty(state) || saveVersion.isPending) return;
        const problems = state.codeHasSyntaxErrors ? 1 : validateCommands(state.commands).length;
        if (problems > 0) {
          message.warning(`Complete or fix ${problems} ${problems === 1 ? 'item' : 'items'} before saving.`);
          return;
        }
        void save(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [save, saveVersion.isPending, message]);

  const goBack = () => {
    if (!selectIsDirty(useEditorStore.getState())) return navigate('/tasks');
    modal.confirm({
      title: 'Leave without saving?',
      content: 'Your unsaved changes will be lost.',
      okText: 'Leave',
      okButtonProps: { danger: true },
      onOk: () => navigate('/tasks'),
    });
  };

  if (isError) {
    return (
      <Result
        status={toApiError(error)?.statusCode === 404 ? '404' : 'error'}
        title={toApiError(error)?.statusCode === 404 ? 'Task not found' : 'Could not load the task'}
        subTitle={getErrorMessage(error)}
        extra={<Button onClick={() => navigate('/tasks')}>Back to tasks</Button>}
      />
    );
  }

  if (isPending || loadedTaskId !== taskId) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <EditorToolbar
        task={task}
        saving={saveVersion.isPending}
        onBack={goBack}
        onSave={(notes) => void save(notes)}
        onOpenHistory={() => setHistoryOpen(true)}
        onRun={() => setRunOpen(true)}
      />
      <div className="min-h-0 flex-1">
        <IdeLayout />
      </div>
      <VersionHistoryDrawer taskId={taskId} open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <RunTaskModal task={task} open={runOpen} onClose={() => setRunOpen(false)} onStarted={(execution) => setExecutionId(execution.id)} />
      <ExecutionOverlay executionId={executionId} onClose={closeExecution} />
    </div>
  );
}
