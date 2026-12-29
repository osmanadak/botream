import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { App, Button, Dropdown, Result, Space, Spin, Tooltip } from 'antd';
import { CloudDownloadOutlined, CloudUploadOutlined, DownOutlined, LaptopOutlined } from '@ant-design/icons';
import { findNode, validateCommands, type TaskDetailDto, type TaskWorkspace } from '@botream/shared';
import { ErrorBoundary } from '@/components/Common/ErrorBoundary';
import { CompareVersionsModal, type CompareSide } from '@/components/Editor/CompareVersionsModal';
import { EditorToolbar } from '@/components/Editor/EditorToolbar';
import { TaskDocumentationDrawer } from '@/components/Documentation/TaskDocumentationDrawer';
import { DebugPanel } from '@/components/Execution/DebugPanel';
import { ExecutionOverlay } from '@/components/Execution/ExecutionOverlay';
import { RunTaskModal } from '@/components/Execution/RunTaskModal';
import { IdeLayout } from '@/components/Editor/IdeLayout';
import { VersionHistoryDrawer } from '@/components/Editor/VersionHistoryDrawer';
import { useWorkspaceActions } from '@/components/Tasks/useWorkspaceActions';
import { useTask, useTaskMutations } from '@/hooks/useTasks';
import { t } from '@/i18n';
import { selectBreakpoints, useDebugStore } from '@/store/debugStore';
import { useEditorDialogsStore } from '@/store/editorDialogsStore';
import { selectIsDirty, useEditorStore } from '@/store/editorStore';
import { useRunRequestStore, type RunRequest } from '@/store/runRequestStore';
import { getErrorMessage, toApiError } from '@/utils/apiError';

/** Scrolls a block into the middle of the editor once it is drawn (right after loading it is not yet). */
function revealBlock(commandId: string, attempts = 20) {
  const row = document.querySelector(`[data-row-id="${CSS.escape(commandId)}"]`);
  if (row) row.scrollIntoView({ block: 'center' });
  else if (attempts > 0) window.setTimeout(() => revealBlock(commandId, attempts - 1), 100);
}

/** The debugger docks under the editor while a debug run is active. */
const DEBUG_PANEL_HEIGHT = 300;

/** Public versions and clones are shown, not edited: only a pulled copy can change. */
const isReadOnly = (task: TaskDetailDto) => task.workspace === 'public' || task.local?.kind !== 'pull';

/**
 * What the editor has loaded; a different task, workspace or kind of copy reloads it, and so does
 * another version in a read-only view (an updated clone, a newer public version).
 */
const loadKey = (task: TaskDetailDto) =>
  `${task.id}:${task.workspace}:${task.local?.kind ?? ''}:${isReadOnly(task) ? (task.workspace === 'local' ? task.local?.baseVersionNumber : task.versionNumber) : ''}`;

export default function TaskEditorPage() {
  const taskId = Number(useParams().id);
  const [searchParams] = useSearchParams();
  const wsParam = searchParams.get('ws');
  const requested: TaskWorkspace | undefined = wsParam === 'public' || wsParam === 'local' ? wsParam : undefined;
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { data: task, isPending, isError, error } = useTask(taskId, requested);
  const { saveDraft } = useTaskMutations();
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [documentationOpen, setDocumentationOpen] = useState(false);
  const [compare, setCompare] = useState<{ left?: CompareSide; right?: CompareSide } | null>(null);
  const [runOpen, setRunOpen] = useState<RunRequest | null>(null);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const closeExecution = useCallback(() => setExecutionId(null), []);
  const debugSession = useDebugStore((state) => (state.session?.taskId === taskId ? state.session : null));
  const breakpoints = useDebugStore(selectBreakpoints(taskId));
  const closeDebug = useCallback(() => useDebugStore.getState().endSession(), []);

  const openIn = useCallback((workspace: TaskWorkspace) => navigate(`/tasks/${taskId}?ws=${workspace}`, { replace: true }), [navigate, taskId]);
  const actions = useWorkspaceActions({
    onLocal: () => openIn('local'),
    onPushed: (pushed) => {
      if (pushed.workspace === 'local') useEditorStore.getState().markSaved(pushed);
      openIn(pushed.workspace);
    },
    onLocalGone: (_task, deleted) => (deleted ? navigate('/tasks') : openIn('public')),
  });

  useEffect(() => {
    if (task && loadKey(task) !== loadedKey) {
      useEditorStore.getState().load(task, isReadOnly(task));
      setLoadedKey(loadKey(task));
      // ?command=<id> (from the selector health report) opens the editor with that block selected
      // (its folded blocks open) and scrolled into view.
      const commandId = searchParams.get('command');
      if (commandId && findNode(task.commands, commandId)) {
        useEditorStore.getState().select(commandId);
        revealBlock(commandId);
      } else if (commandId) {
        message.info(t('That command is no longer in this task.'));
      }
      // ?start=ai (New task → Describe it to AI) opens the AI Task Generator once.
      if (searchParams.get('start') === 'ai' && !isReadOnly(task)) {
        useEditorDialogsStore.getState().show('ai');
        navigate(`/tasks/${task.id}?ws=${task.workspace}`, { replace: true });
      }
    }
  }, [task, loadedKey, searchParams, navigate, message]);

  // Dialogs of the editor do not stay open for the next task.
  useEffect(() => () => useEditorDialogsStore.getState().close(), []);

  // Leave the editor in a clean state for the next task.
  useEffect(() => () => useEditorStore.setState({ taskId: null, readOnly: false, selectedId: null, selectedIds: [], mode: 'blocks' }), []);

  // Warn before closing the browser tab with unsaved changes.
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (selectIsDirty(useEditorStore.getState())) event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  const save = useCallback(async () => {
    const { commands } = useEditorStore.getState();
    try {
      const saved = await saveDraft.mutateAsync({ id: taskId, commands });
      useEditorStore.getState().markSaved(saved);
      message.success(t('Saved to your local copy'));
    } catch (err) {
      const apiError = toApiError(err);
      if (apiError?.statusCode === 409) modal.warning({ title: t('Cannot save'), content: apiError.message });
      else message.error(getErrorMessage(err, t('Save failed')));
    }
  }, [taskId, saveDraft, message, modal]);

  // Ctrl+S / Cmd+S saves when possible.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        const state = useEditorStore.getState();
        if (state.readOnly || !selectIsDirty(state) || saveDraft.isPending) return;
        const problems = state.codeHasSyntaxErrors ? 1 : validateCommands(state.commands).length;
        if (problems > 0) {
          message.warning(problems === 1 ? t('Complete or fix 1 item before saving.') : t('Complete or fix {count} items before saving.', { count: problems }));
          return;
        }
        void save();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [save, saveDraft.isPending, message]);

  // Run from here / Debug from here in a block's menu: the same checks as the toolbar buttons.
  const runRequest = useRunRequestStore((state) => state.request);
  useEffect(() => {
    if (!runRequest) return;
    useRunRequestStore.getState().clear();
    if (debugSession) message.warning(t('A debug run is active: continue or stop it first'));
    else if (selectIsDirty(useEditorStore.getState())) message.warning(t('Save your changes first: agents run the saved local copy'));
    else setRunOpen(runRequest);
  }, [runRequest, debugSession, message]);

  const goBack = () => {
    // Back to the workspace and folder the task is in.
    const params = new URLSearchParams();
    if (task?.workspace === 'public') params.set('ws', 'public');
    if (task?.folderId) params.set('folder', String(task.folderId));
    const query = params.toString();
    const target = query ? `/tasks?${query}` : '/tasks';
    if (!selectIsDirty(useEditorStore.getState())) return navigate(target);
    modal.confirm({
      title: t('Leave without saving?'),
      content: t('Your unsaved changes will be lost.'),
      okText: t('Leave'),
      okButtonProps: { danger: true },
      onOk: () => navigate(target),
    });
  };

  if (isError) {
    const notFound = toApiError(error)?.statusCode === 404;
    return (
      <Result
        status={notFound ? '404' : 'error'}
        title={notFound ? t('Task not found') : t('Could not load the task')}
        subTitle={getErrorMessage(error)}
        extra={
          <Space>
            {requested === 'local' && <Button onClick={() => openIn('public')}>{t('Open the public version')}</Button>}
            <Button onClick={() => navigate('/tasks')}>{t('Back to tasks')}</Button>
          </Space>
        }
      />
    );
  }

  if (isPending || loadedKey !== loadKey(task)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spin size="large" />
      </div>
    );
  }

  const pulledByMe = task.local?.kind === 'pull';
  const menu = actions.menuItems(task, task.workspace).filter((item) => item && 'key' in item && item.key !== 'push' && item.key !== 'pull');
  const more = menu.length > 0 && (
    <Dropdown menu={{ items: menu }} trigger={['click']} placement="bottomRight">
      <Button icon={<DownOutlined />} aria-label={t('More workspace actions')} />
    </Dropdown>
  );

  let workspaceActions;
  if (task.workspace === 'local' && pulledByMe) {
    const nothingToPush = task.versionNumber !== null && !task.local?.modified;
    workspaceActions = (
      <Space.Compact>
        <Tooltip title={nothingToPush ? t('Nothing to push: your local copy is the same as the public version') : t('Publish your local copy as the next public version')}>
          <Button
            color="gold"
            variant="solid"
            icon={<CloudUploadOutlined />}
            disabled={nothingToPush}
            onClick={() => {
              if (selectIsDirty(useEditorStore.getState())) message.warning(t('Save your changes first: the saved local copy is pushed'));
              else actions.push(task);
            }}
          >
            {t('Push')}
          </Button>
        </Tooltip>
        {more}
      </Space.Compact>
    );
  } else if (task.workspace === 'public' && task.local) {
    workspaceActions = (
      <Space.Compact>
        <Button type="primary" icon={<LaptopOutlined />} onClick={() => openIn('local')}>
          {t('Open local copy')}
        </Button>
        {more}
      </Space.Compact>
    );
  } else {
    const lockedBy = task.pulledBy && !pulledByMe ? task.pulledBy : null;
    workspaceActions = (
      <Space.Compact>
        <Tooltip title={lockedBy ? t('Pulled by {user}: you can clone it meanwhile', { user: lockedBy }) : t('Copy to your local workspace to change it (locks it for others)')}>
          <Button type="primary" icon={<CloudDownloadOutlined />} disabled={lockedBy !== null} onClick={() => void actions.pull(task)}>
            {t('Pull')}
          </Button>
        </Tooltip>
        {more}
      </Space.Compact>
    );
  }

  // Compare: the local copy in the editor against a version, else two versions.
  const editorSide = task.workspace === 'local' ? { label: pulledByMe ? t('Your local copy (editor)') : t('Your local clone'), text: useEditorStore.getState().code } : undefined;
  const openCompare = (versionNumber?: number) => {
    if (versionNumber === undefined) setCompare({});
    else if (editorSide) setCompare({ left: versionNumber, right: 'editor' });
    else setCompare({ left: versionNumber > 1 ? versionNumber - 1 : versionNumber, right: versionNumber });
  };

  return (
    <div className="flex h-full flex-col">
      <EditorToolbar
        task={task}
        saving={saveDraft.isPending}
        onBack={goBack}
        onSave={() => void save()}
        onOpenHistory={() => setHistoryOpen(true)}
        onCompare={() => openCompare()}
        onOpenDocumentation={() => setDocumentationOpen(true)}
        workspaceActions={workspaceActions}
        onRun={() => setRunOpen({ mode: 'run' })}
        onDebug={() => setRunOpen({ mode: 'debug' })}
        debugging={debugSession !== null}
      />
      <div className="min-h-0 flex-1">
        <IdeLayout />
      </div>
      {debugSession && (
        <div className="shrink-0" style={{ height: DEBUG_PANEL_HEIGHT }}>
          <ErrorBoundary area={t('debugger')} compact>
            <DebugPanel executionId={debugSession.executionId} onClose={closeDebug} />
          </ErrorBoundary>
        </div>
      )}
      <VersionHistoryDrawer
        taskId={taskId}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onCompare={(versionNumber) => {
          setHistoryOpen(false);
          openCompare(versionNumber);
        }}
      />
      <TaskDocumentationDrawer
        taskId={taskId}
        open={documentationOpen}
        initialSource={task.workspace === 'local' ? 'local' : 'published'}
        editorDirty={documentationOpen && selectIsDirty(useEditorStore.getState())}
        onClose={() => setDocumentationOpen(false)}
      />
      <CompareVersionsModal taskId={taskId} open={compare !== null} onClose={() => setCompare(null)} editor={editorSide} initial={compare ?? undefined} />
      <RunTaskModal
        task={task}
        open={runOpen !== null}
        // Only breakpoints on blocks that still exist (deleted blocks may leave some behind).
        startAt={runOpen?.startAt}
        debug={
          runOpen?.mode === 'debug'
            ? {
                // Run to here: one more stop for this run only.
                breakpoints: [...new Set([...breakpoints, ...(runOpen.stopAt ? [runOpen.stopAt] : [])])].filter((id) => findNode(useEditorStore.getState().commands, id)),
                ...(runOpen.stopAt ? { stopAt: runOpen.stopAt } : {}),
              }
            : undefined
        }
        onClose={() => setRunOpen(null)}
        onStarted={(execution) => {
          if (runOpen?.mode === 'debug') useDebugStore.getState().startSession(execution.id, taskId);
          else setExecutionId(execution.id);
        }}
      />
      <ExecutionOverlay executionId={executionId} onClose={closeExecution} />
      {actions.dialogs}
    </div>
  );
}
