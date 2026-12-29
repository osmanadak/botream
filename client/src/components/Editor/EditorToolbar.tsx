import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, Button, Popover, Space, Tag, Tooltip } from 'antd';
import {
  ArrowLeftOutlined,
  BugOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  ExclamationCircleFilled,
  FileTextOutlined,
  CaretRightFilled,
  CloudOutlined,
  DiffOutlined,
  HistoryOutlined,
  LaptopOutlined,
  LockOutlined,
  RedoOutlined,
  SaveOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { analyzeDsl, validateCommands, type DslDiagnostic, type TaskDetailDto } from '@botream/shared';
import { t } from '@/i18n';
import { TemplatePickerModal } from '@/components/Templates/TemplatePickerModal';
import { useAuthStore } from '@/store/authStore';
import { useEditorDialogsStore } from '@/store/editorDialogsStore';
import { selectCanRedo, selectCanUndo, selectIsDirty, useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { AiTaskGeneratorModal } from './AiTaskGeneratorModal';
import { WebRecorderModal } from './WebRecorderModal';

/**
 * Ctrl+Z undoes, Ctrl+Y / Ctrl+Shift+Z redoes an editor change anywhere on the page, except
 * while typing in a text field or the code editor, which keep their own undo.
 */
function useUndoShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const isZ = key === 'z' || event.code === 'KeyZ';
      const isY = key === 'y' || event.code === 'KeyY';
      if (!isZ && !isY) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"], .monaco-editor')) return;
      event.preventDefault();
      const store = useEditorStore.getState();
      if (isY || event.shiftKey) store.redo();
      else store.undo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

interface EditorToolbarProps {
  task: TaskDetailDto;
  saving: boolean;
  onBack: () => void;
  /** Saves to the local (pulled) copy. */
  onSave: () => void;
  onOpenHistory: () => void;
  onCompare: () => void;
  /** Opens the task's documentation (description, notes, generated summary, PDF). */
  onOpenDocumentation?: () => void;
  /** Pull / push / clone buttons for the workspace the task is shown in. */
  workspaceActions: ReactNode;
  onRun: () => void;
  onDebug: () => void;
  /** A debug run of this task is active (the debug panel is open). */
  debugging: boolean;
}

function ProblemList({ problems, onPick }: { problems: DslDiagnostic[]; onPick: (problem: DslDiagnostic) => void }) {
  return (
    <ul className="m-0 max-h-80 w-96 list-none overflow-auto p-0">
      {problems.map((problem, index) => (
        <li key={index}>
          <button
            type="button"
            onClick={() => onPick(problem)}
            className="flex w-full cursor-pointer items-start gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left hover:bg-gray-100"
          >
            {problem.code === 'missing-param' ? (
              <ExclamationCircleFilled style={{ color: palette.warning, marginTop: 3 }} />
            ) : (
              <CloseCircleFilled style={{ color: palette.danger, marginTop: 3 }} />
            )}
            <span style={{ color: palette.text, fontSize: 13 }}>
              {problem.message}
              {problem.line > 0 && <span style={{ color: palette.textSubtle }}> · {t('line {line}', { line: problem.line })}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Where the shown commands come from: the local copy (pulled or cloned) or the public version. */
function WorkspaceTags({ task }: { task: TaskDetailDto }) {
  const local = task.workspace === 'local' ? task.local : null;
  const tag = (children: ReactNode, color?: string, icon?: ReactNode) => (
    <Tag bordered={false} color={color} icon={icon} style={{ marginInlineEnd: 0 }}>
      {children}
    </Tag>
  );
  if (!local) {
    return (
      <>
        {tag(t('Public · v{version}', { version: task.versionNumber ?? '?' }), undefined, <CloudOutlined />)}
        {task.pulledBy && tag(t('Pulled by {user}', { user: task.pulledBy }), 'orange', <LockOutlined />)}
        {tag(t('Read-only'))}
      </>
    );
  }
  if (local.kind === 'clone') {
    return (
      <>
        {tag(t('Local clone of v{version}', { version: local.baseVersionNumber }), 'blue', <LaptopOutlined />)}
        {tag(t('Read-only'))}
      </>
    );
  }
  return tag(
    local.baseVersionNumber ? t('Local · pulled from v{version}', { version: local.baseVersionNumber }) : t('Local · never pushed'),
    'blue',
    <LaptopOutlined />,
  );
}

export function EditorToolbar({ task, saving, onBack, onSave, onOpenHistory, onCompare, onOpenDocumentation, workspaceActions, onRun, onDebug, debugging }: EditorToolbarProps) {
  const canDebug = useAuthStore((state) => state.can('tasks.debug'));
  const commands = useEditorStore((state) => state.commands);
  const code = useEditorStore((state) => state.code);
  const codeHasSyntaxErrors = useEditorStore((state) => state.codeHasSyntaxErrors);
  const isDirty = useEditorStore(selectIsDirty);
  const readOnly = useEditorStore((state) => state.readOnly);
  const canUndo = useEditorStore(selectCanUndo);
  const canRedo = useEditorStore(selectCanRedo);
  useUndoShortcuts();
  // The AI generator and the template gallery also open from the empty task and the New task dialog.
  const openDialog = useEditorDialogsStore((state) => state.open);
  const closeDialog = useEditorDialogsStore((state) => state.close);
  const setAiOpen = (open: boolean) => (open ? useEditorDialogsStore.getState().show('ai') : closeDialog());
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);

  const problems = useMemo(
    () => (codeHasSyntaxErrors ? analyzeDsl(code).diagnostics : validateCommands(commands)),
    [codeHasSyntaxErrors, code, commands],
  );

  const pickProblem = (problem: DslDiagnostic) => {
    const store = useEditorStore.getState();
    if (codeHasSyntaxErrors) store.setMode('code');
    else if (problem.commandId) {
      store.setMode('blocks');
      store.select(problem.commandId);
    }
    setProblemsOpen(false);
  };

  // Warnings (e.g. a `$name` without its closing `$`) are shown but do not block saving.
  const blocking = problems.filter((problem) => problem.severity === 'error');
  const onlyIncomplete = problems.length > 0 && problems.every((problem) => problem.code === 'missing-param' || problem.severity === 'warning');
  const problemColor = onlyIncomplete ? palette.warning : palette.danger;
  const canSave = isDirty && blocking.length === 0 && !saving;
  const saveBlockedReason =
    blocking.length > 0 ? t('Fix the problems before saving') : !isDirty ? t('No unsaved changes') : undefined;
  // Agents run the saved local copy (or the public version), so running unsaved edits would be misleading.
  const runBlockedReason = debugging
    ? t('A debug run is active: continue or stop it first')
    : isDirty
      ? t('Save your changes first: agents run the saved local copy')
      : undefined;
  const runHint = task.workspace === 'local' ? t('Runs your local copy') : t('Runs public version {version}', { version: task.versionNumber ?? '' });

  return (
    <div
      className="flex h-14 shrink-0 items-center gap-3 px-4"
      style={{ background: palette.surface, borderBottom: `1px solid ${palette.border}` }}
    >
      <Tooltip title={t('Back to tasks')}>
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} aria-label={t('Back to tasks')} />
      </Tooltip>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate" style={{ fontWeight: 650, color: palette.textStrong, fontSize: 15 }}>
            {task.name}
          </span>
          <WorkspaceTags task={task} />
          {task.workspace === 'local' && task.local?.kind === 'pull' && task.local.modified && !isDirty && (
            <span style={{ color: palette.textMuted, fontSize: 12, whiteSpace: 'nowrap' }}>{t('Not pushed')}</span>
          )}
          {isDirty && (
            <span className="inline-flex items-center gap-1.5" style={{ color: palette.warning, fontSize: 12, whiteSpace: 'nowrap' }}>
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: palette.warning }} />
              {t('Unsaved changes')}
            </span>
          )}
        </div>
      </div>

      <Space className="ml-auto" size={8}>
        {readOnly ? null : problems.length > 0 ? (
          <Popover
            open={problemsOpen}
            onOpenChange={setProblemsOpen}
            trigger="click"
            placement="bottomRight"
            title={onlyIncomplete ? t('Fields to complete') : problems.length === 1 ? t('1 problem') : t('{count} problems', { count: problems.length })}
            content={<ProblemList problems={problems} onPick={pickProblem} />}
          >
            <Button type="text">
              <Badge count={problems.length} size="small" color={problemColor} offset={[6, -2]}>
                <span style={{ color: problemColor }}>{onlyIncomplete ? t('To complete') : t('Problems')}</span>
              </Badge>
            </Button>
          </Popover>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2" style={{ color: palette.success, fontSize: 13, whiteSpace: 'nowrap' }}>
            <CheckCircleFilled /> {t('No problems')}
          </span>
        )}
        {!readOnly && (
        <Space.Compact>
          <Tooltip title={t('Undo (Ctrl+Z)')}>
            <Button icon={<UndoOutlined />} aria-label={t('Undo')} disabled={!canUndo} onClick={() => useEditorStore.getState().undo()} />
          </Tooltip>
          <Tooltip title={t('Redo (Ctrl+Y)')}>
            <Button icon={<RedoOutlined />} aria-label={t('Redo')} disabled={!canRedo} onClick={() => useEditorStore.getState().redo()} />
          </Tooltip>
        </Space.Compact>
        )}
        {!readOnly && (
          <Space.Compact>
            <Tooltip title={t('Record what you do in Chrome and in Windows programs, and add it as commands')}>
              <Button icon={<VideoCameraOutlined />} onClick={() => setRecorderOpen(true)}>
                {t('Record')}
              </Button>
            </Tooltip>
            <Button icon={<ThunderboltOutlined />} onClick={() => setAiOpen(true)}>
              {t('AI Task Generator')}
            </Button>
          </Space.Compact>
        )}
        <AiTaskGeneratorModal open={openDialog === 'ai' && !readOnly} onClose={closeDialog} />
        <TemplatePickerModal open={openDialog === 'templates' && !readOnly} onClose={closeDialog} />
        <WebRecorderModal open={recorderOpen} onClose={() => setRecorderOpen(false)} />
        <Space.Compact>
          <Button icon={<HistoryOutlined />} onClick={onOpenHistory}>
            {t('History')}
          </Button>
          <Tooltip title={t('Compare versions, or your local copy with a version')}>
            <Button icon={<DiffOutlined />} onClick={onCompare} aria-label={t('Compare versions')} />
          </Tooltip>
          {onOpenDocumentation && (
            <Tooltip title={t('Documentation: technical description, developer notes, generated summary and PDF')}>
              <Button icon={<FileTextOutlined />} onClick={onOpenDocumentation} aria-label={t('Documentation')} />
            </Tooltip>
          )}
        </Space.Compact>
        <Space.Compact>
          <Tooltip title={runBlockedReason ?? runHint}>
            <Button color="green" variant="solid" icon={<CaretRightFilled />} disabled={runBlockedReason !== undefined} onClick={onRun}>
              {t('Run')}
            </Button>
          </Tooltip>
          {canDebug && (
            <Tooltip title={runBlockedReason ?? t('Run with the debugger: stop at breakpoints (F9), step, look at variables')}>
              <Button icon={<BugOutlined />} disabled={runBlockedReason !== undefined} onClick={onDebug}>
                {t('Debug')}
              </Button>
            </Tooltip>
          )}
        </Space.Compact>
        {!readOnly && (
          <Tooltip title={saveBlockedReason ?? t('Save to your local copy (Ctrl+S). Push to publish it.')}>
            <Button color="blue" variant="solid" icon={<SaveOutlined />} loading={saving} disabled={!canSave} onClick={onSave}>
              {t('Save')}
            </Button>
          </Tooltip>
        )}
        {workspaceActions}
      </Space>    </div>
  );
}
