import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Modal, Select, Spin } from 'antd';
import { LoadingOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { describeRecording, findNode, referenceTo, referencedName, type Command, type RecordedWindow } from '@botream/shared';
import { captureWindowFor, existingWindowVariable } from '@/components/PropertiesPanel/desktopCapture';
import { useAgents } from '@/hooks/useExecutions';
import { rememberComputerAgent, usePreselectComputerAgent } from '@/hooks/useComputerAgent';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { captureService } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';
import { editorActions } from './editorActions';
import { RecordingReview } from './RecordingReview';

type Stage =
  | { name: 'choose-agent' }
  | { name: 'recording' }
  | { name: 'review'; recorded: Command[]; description: string }
  | { name: 'error'; message: string };

interface WebRecorderModalProps {
  open: boolean;
  onClose: () => void;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** `*` and `?` wildcards, case-insensitive, as window variables match titles and programs. */
function matchesPattern(pattern: string, value: string): boolean {
  const regex = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${regex}$`, 'i').test(value);
}

/**
 * The browser and window the selected command works on: `--browser:$x$` / `--window:$w$`, or the
 * variable the selected command declares (`browser --action:open --output:x`, `window --action:open|attach`,
 * `set --type:window`). The recording uses them instead of declaring its own.
 */
function selectedTargets(): { browser?: string; window?: string } {
  const { commands, selectedId } = useEditorStore.getState();
  const found = selectedId ? findNode(commands, selectedId) : null;
  if (!found || found.isClause) return {};
  const command = found.node as Command;
  const { params } = command;
  const browser = referencedName(params.browser) ?? (command.type === 'browser' && params.action === 'open' ? params.output : undefined);
  const window =
    referencedName(params.window) ??
    (command.type === 'window' && (params.action === 'open' || params.action === 'attach')
      ? params.output
      : command.type === 'set' && params.type === 'window'
        ? params.name
        : undefined);
  return { ...(browser ? { browser } : {}), ...(window ? { window } : {}) };
}

/**
 * A window variable for a recorded window: the selected command's when its declaration matches
 * that window (program, or title with wildcards), else one the task already has for the program.
 */
function windowVariableFor(window: RecordedWindow, selectedWindow: string | undefined): string | undefined {
  const { commands } = useEditorStore.getState();
  const program = window.path ? fileName(window.path) : null;
  if (selectedWindow) {
    const declared = captureWindowFor(commands, referenceTo(selectedWindow));
    const samePath = declared?.path !== undefined && program !== null && matchesPattern(fileName(declared.path), program);
    const sameTitle = declared?.title !== undefined && matchesPattern(declared.title, window.title);
    if (samePath || sameTitle) return selectedWindow;
  }
  return existingWindowVariable(commands, program, window.title) ?? undefined;
}

/**
 * Records what the user does in Chrome (through the agent and the Botream extension) and in Windows
 * programs (through the agent's desktop recorder), then inserts the steps as commands: browser
 * pages, `capture` and `desktop` per click, text and choice, `sendkeys` for what was typed.
 * Stop here, in the red bar the page shows, or in the bar at the bottom of the screen.
 */
export function WebRecorderModal({ open, onClose }: WebRecorderModalProps) {
  const { message } = App.useApp();
  const { data: agents = [], isPending: agentsLoading } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [stage, setStage] = useState<Stage>({ name: 'recording' });
  const [agentId, setAgentId] = useState<number | undefined>();
  const [stopping, setStopping] = useState(false);
  usePreselectComputerAgent(stage.name === 'choose-agent', agents, agentId, setAgentId);
  const [comparing, setComparing] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const start = useCallback(
    async (chosenAgentId: number | undefined) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setStage({ name: 'recording' });
      setStopping(false);
      try {
        const result = await captureService.recordWeb(chosenAgentId, controller.signal);
        if (controller.signal.aborted) return;
        if (result.status === 'recorded') {
          rememberComputerAgent(chosenAgentId);
          const targets = selectedTargets();
          const recorded = editorActions.recordedCommands(result.steps, (window) => windowVariableFor(window, targets.window), targets.browser);
          if (recorded.length === 0) {
            message.info(t('Nothing was recorded'));
            onCloseRef.current();
          } else {
            // Insert as recorded, or refine with AI first.
            setStage({ name: 'review', recorded, description: describeRecording(result.steps) });
          }
        } else if (result.status === 'cancelled') {
          message.info(result.message ?? t('Recording cancelled'));
          onCloseRef.current();
        } else {
          setStage({ name: 'error', message: result.message ?? t('The recording failed') });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) setStage({ name: 'choose-agent' });
        else setStage({ name: 'error', message: getErrorMessage(error, t('The recording could not start')) });
      }
    },
    [message],
  );

  useEffect(() => {
    if (!open) return;
    setAgentId(undefined);
    void start(undefined);
    return () => abort.current?.abort();
  }, [open, start]);

  const cancel = () => {
    abort.current?.abort();
    onCloseRef.current();
  };

  const stop = async () => {
    setStopping(true);
    try {
      // The pending start request answers with the steps; nothing else to do here.
      if (!(await captureService.finishRecording(agentId))) message.warning(t('No recording is running'));
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not stop the recording')));
      setStopping(false);
    }
  };

  const footer =
    stage.name === 'review' ? null : stage.name === 'choose-agent' ? (
      <>
        <Button onClick={cancel}>{t('Cancel')}</Button>
        <Button type="primary" disabled={agentId === undefined} onClick={() => void start(agentId)}>
          {t('Start recording')}
        </Button>
      </>
    ) : stage.name === 'error' ? (
      <>
        <Button onClick={cancel}>{t('Close')}</Button>
        <Button type="primary" onClick={() => void start(agentId)}>
          {t('Try again')}
        </Button>
      </>
    ) : (
      <>
        <Button onClick={cancel}>{t('Discard')}</Button>
        <Button type="primary" danger loading={stopping} onClick={() => void stop()}>
          {t('Stop and add the steps')}
        </Button>
      </>
    );

  return (
    <Modal
      open={open}
      onCancel={cancel}
      title={
        <span className="flex items-center gap-2">
          <VideoCameraOutlined style={{ color: palette.danger }} /> {t('Record')}
        </span>
      }
      footer={footer}
      width={stage.name === 'review' && comparing ? 1100 : 520}
      maskClosable={false}
      destroyOnHidden
    >
      {stage.name === 'recording' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Spin indicator={<LoadingOutlined style={{ fontSize: 28, color: palette.danger }} spin />} />
          <div style={{ fontWeight: 600, color: palette.textStrong, fontSize: 15 }}>{t('Recording: do the steps in Chrome or in your Windows programs')}</div>
          <div style={{ color: palette.textMuted, fontSize: 13, maxWidth: 400 }}>
            {t(
              'Clicks, text, choices, keys and shortcuts, and the pages you open are noted. A dashed red frame shows the element under the mouse and each recorded step flashes green; the red bar shows the last step. Passwords are not recorded.',
            )}{' '}
            {t('When you are done, click')} <b>{t('Stop')}</b>{' '}
            {t(
              'in a bar or here; the steps are added after the selected block and use its browser or window variable when it has one (otherwise the recording declares its own).',
            )}
          </div>
        </div>
      )}
      {stage.name === 'review' && (
        <RecordingReview
          recorded={stage.recorded}
          description={t('Recorded: {description}', { description: stage.description })}
          onComparing={setComparing}
          onInsertRecorded={() => {
            const added = editorActions.insertAfterSelection(stage.recorded);
            message.success(t('Added {count} commands', { count: added }));
            onCloseRef.current();
          }}
          onInsertRefined={(code) => {
            const added = editorActions.insertRefinedCode(code);
            if (added === null) message.error(t('The refined code is not valid DSL'));
            else {
              message.success(t('Added {count} commands, refined by AI', { count: added }));
              onCloseRef.current();
            }
          }}
        />
      )}
      {stage.name === 'choose-agent' && (
        <div className="py-2">
          <div style={{ color: palette.textMuted, marginBottom: 8 }}>{t('Several agents are online. Choose the one on this computer:')}</div>
          <Select
            className="w-full"
            placeholder={t('Agent')}
            loading={agentsLoading}
            value={agentId}
            onChange={setAgentId}
            options={online.map((agent) => ({ value: agent.id, label: `${agent.name}${agent.machineName ? ` (${agent.machineName})` : ''}` }))}
          />
        </div>
      )}
      {stage.name === 'error' && (
        <Alert
          type="warning"
          showIcon
          message={stage.message}
          description={t(
            'The Botream Agent tray app must run on this computer. To record in Chrome, the Botream Element Capture extension must be installed there too.',
          )}
          className="my-2"
        />
      )}
    </Modal>
  );
}
