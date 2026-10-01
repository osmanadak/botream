import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { App, Button, Result, Spin } from 'antd';
import { findNode, validateCommands } from '@task1/shared';
import { ErrorBoundary } from '@/components/Common/ErrorBoundary';
import { EditorToolbar } from '@/components/Editor/EditorToolbar';
import { DebugPanel } from '@/components/Execution/DebugPanel';
import { ExecutionOverlay } from '@/components/Execution/ExecutionOverlay';
import { RunTaskModal } from '@/components/Execution/RunTaskModal';
import { IdeLayout } from '@/components/Editor/IdeLayout';
import { VersionHistoryDrawer } from '@/components/Editor/VersionHistoryDrawer';
import { useTask, useTaskMutations } from '@/hooks/useTasks';
import { selectBreakpoints, useDebugStore } from '@/store/debugStore';
import { selectIsDirty, useEditorStore } from '@/store/editorStore';
import { useRunRequestStore, type RunRequest } from '@/store/runRequestStore';
import { getErrorMessage, toApiError } from '@/utils/apiError';

/** The debugger docks under the editor while a debug run is active. */
const DEBUG_PANEL_HEIGHT = 300;

export default function TaskEditorPage() {
  const taskId = Number(useParams().id);
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { data: task, isPending, isError, error } = useTask(taskId);
  const { saveVersion } = useTaskMutations();
  const loadedTaskId = useEditorStore((state) => state.taskId);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [runOpen, setRunOpen] = useState<RunRequest | null>(null);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const closeExecution = useCallback(() => setExecutionId(null), []);
  const debugSession = useDebugStore((state) => (state.session?.taskId === taskId ? state.session : null));
  const breakpoints = useDebugStore(selectBreakpoints(taskId));
  const closeDebug = useCallback(() => useDebugStore.getState().endSession(), []);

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

  // Run from here / Debug from here in a block's menu: the same checks as the toolbar buttons.
  const runRequest = useRunRequestStore((state) => state.request);
  useEffect(() => {
    if (!runRequest) return;
    useRunRequestStore.getState().clear();
    const state = useEditorStore.getState();
    if (debugSession) message.warning('A debug run is active: continue or stop it first');
    else if (!state.baseVersionNumber) message.warning('Save the task before running it');
    else if (selectIsDirty(state)) message.warning('Save your changes first: agents run the saved version');
    else setRunOpen(runRequest);
  }, [runRequest, debugSession, message]);

  const goBack = () => {
    // Back to the folder the task is in.
    const target = task?.folderId ? `/tasks?folder=${task.folderId}` : '/tasks';
    if (!selectIsDirty(useEditorStore.getState())) return navigate(target);
    modal.confirm({
      title: 'Leave without saving?',
      content: 'Your unsaved changes will be lost.',
      okText: 'Leave',
      okButtonProps: { danger: true },
      onOk: () => navigate(target),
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
        onRun={() => setRunOpen({ mode: 'run' })}
        onDebug={() => setRunOpen({ mode: 'debug' })}
        debugging={debugSession !== null}
      />
      <div className="min-h-0 flex-1">
        <IdeLayout />
      </div>
      {debugSession && (
        <div className="shrink-0" style={{ height: DEBUG_PANEL_HEIGHT }}>
          <ErrorBoundary area="debugger" compact>
            <DebugPanel executionId={debugSession.executionId} onClose={closeDebug} />
          </ErrorBoundary>
        </div>
      )}
      <VersionHistoryDrawer taskId={taskId} open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <RunTaskModal
        task={task}
        open={runOpen !== null}
        // Only breakpoints on blocks that still exist (deleted blocks may leave some behind).
        startAt={runOpen?.startAt}
        debug={runOpen?.mode === 'debug' ? { breakpoints: breakpoints.filter((id) => findNode(useEditorStore.getState().commands, id)) } : undefined}
        onClose={() => setRunOpen(null)}
        onStarted={(execution) => {
          if (runOpen?.mode === 'debug') useDebugStore.getState().startSession(execution.id, taskId);
          else setExecutionId(execution.id);
        }}
      />
      <ExecutionOverlay executionId={executionId} onClose={closeExecution} />
    </div>
  );
}
