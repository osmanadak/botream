import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Modal, Select, Spin } from 'antd';
import { ChromeOutlined, LoadingOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { describeRecording } from '@task1/shared';
import { useAgents } from '@/hooks/useExecutions';
import { captureService } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';
import { editorActions } from './editorActions';

type Stage = { name: 'choose-agent' } | { name: 'recording' } | { name: 'error'; message: string };

interface WebRecorderModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Records what the user does in Chrome (through the agent and the Robira extension) and inserts
 * the steps as commands: `browser --action:open`, then a `capture` per click, text, choice and
 * submit. Stop here or in the red banner the page shows.
 */
export function WebRecorderModal({ open, onClose }: WebRecorderModalProps) {
  const { message } = App.useApp();
  const { data: agents = [], isPending: agentsLoading } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [stage, setStage] = useState<Stage>({ name: 'recording' });
  const [agentId, setAgentId] = useState<number | undefined>();
  const [stopping, setStopping] = useState(false);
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
          const added = editorActions.insertRecording(result.steps);
          if (added === 0) message.info('Nothing was recorded');
          else message.success(`Added ${added} commands: ${describeRecording(result.steps)}`);
          onCloseRef.current();
        } else if (result.status === 'cancelled') {
          message.info(result.message ?? 'Recording cancelled');
          onCloseRef.current();
        } else {
          setStage({ name: 'error', message: result.message ?? 'The recording failed' });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) setStage({ name: 'choose-agent' });
        else setStage({ name: 'error', message: getErrorMessage(error, 'The recording could not start') });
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
      if (!(await captureService.finishRecording(agentId))) message.warning('No recording is running');
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not stop the recording'));
      setStopping(false);
    }
  };

  const footer =
    stage.name === 'choose-agent' ? (
      <>
        <Button onClick={cancel}>Cancel</Button>
        <Button type="primary" disabled={agentId === undefined} onClick={() => void start(agentId)}>
          Start recording
        </Button>
      </>
    ) : stage.name === 'error' ? (
      <>
        <Button onClick={cancel}>Close</Button>
        <Button type="primary" onClick={() => void start(agentId)}>
          Try again
        </Button>
      </>
    ) : (
      <>
        <Button onClick={cancel}>Discard</Button>
        <Button type="primary" danger loading={stopping} onClick={() => void stop()}>
          Stop and add the steps
        </Button>
      </>
    );

  return (
    <Modal
      open={open}
      onCancel={cancel}
      title={
        <span className="flex items-center gap-2">
          <VideoCameraOutlined style={{ color: palette.danger }} /> Record in the browser
        </span>
      }
      footer={footer}
      width={480}
      maskClosable={false}
      destroyOnHidden
    >
      {stage.name === 'recording' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Spin indicator={<LoadingOutlined style={{ fontSize: 28, color: palette.danger }} spin />} />
          <div style={{ fontWeight: 600, color: palette.textStrong, fontSize: 15 }}>
            <ChromeOutlined /> Switch to Chrome and do the steps
          </div>
          <div style={{ color: palette.textMuted, fontSize: 13, maxWidth: 380 }}>
            Clicks, text you type, choices and pages you open are noted (a red banner shows the count). Passwords are not recorded. When you are done,
            click <b>Stop</b> in the banner or here; the steps are added after the selected block.
          </div>
        </div>
      )}
      {stage.name === 'choose-agent' && (
        <div className="py-2">
          <div style={{ color: palette.textMuted, marginBottom: 8 }}>Several agents are online. Choose the one on this computer:</div>
          <Select
            className="w-full"
            placeholder="Agent"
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
          description="The Robira Agent tray app must run on this computer and the Robira Element Capture extension must be installed in Chrome."
          className="my-2"
        />
      )}
    </Modal>
  );
}
