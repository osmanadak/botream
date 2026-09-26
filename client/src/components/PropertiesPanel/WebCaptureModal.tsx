import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Modal, Select, Spin } from 'antd';
import { AimOutlined, ChromeOutlined, LoadingOutlined } from '@ant-design/icons';
import type { CapturedWebElement } from '@task1/shared';
import { useAgents } from '@/hooks/useExecutions';
import { captureService } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';

type Stage = { name: 'choose-agent' } | { name: 'waiting' } | { name: 'error'; message: string };

interface WebCaptureModalProps {
  open: boolean;
  onPick: (element: CapturedWebElement) => void;
  onClose: () => void;
}

/**
 * Runs a web element capture: the agent on this computer tells the Task1 Chrome extension to
 * show its picker; the user clicks the element in Chrome and the selector comes back here.
 */
export function WebCaptureModal({ open, onPick, onClose }: WebCaptureModalProps) {
  const { message } = App.useApp();
  const { data: agents = [], isPending: agentsLoading } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [stage, setStage] = useState<Stage>({ name: 'waiting' });
  const [agentId, setAgentId] = useState<number | undefined>();
  const abort = useRef<AbortController | null>(null);
  // Parents pass new callbacks on every render; the running capture must not restart because of that.
  const callbacks = useRef({ onPick, onClose });
  callbacks.current = { onPick, onClose };

  const start = useCallback(
    async (chosenAgentId: number | undefined) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setStage({ name: 'waiting' });
      try {
        const outcome = await captureService.captureWebElement(chosenAgentId, controller.signal);
        if (controller.signal.aborted) return;
        const { onPick, onClose } = callbacks.current;
        if (outcome.status === 'captured') {
          onPick(outcome.element);
          const { tagName, text } = outcome.element;
          message.success(`Captured <${tagName}>${text ? ` "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : ''}`);
          onClose();
        } else if (outcome.status === 'cancelled') {
          message.info(outcome.message ?? 'Capture cancelled');
          onClose();
        } else {
          setStage({ name: 'error', message: outcome.message ?? 'The capture failed' });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) setStage({ name: 'choose-agent' });
        else setStage({ name: 'error', message: getErrorMessage(error, 'The capture could not start') });
      }
    },
    [message],
  );

  // Start as soon as the dialog opens; the server asks for an agent only when it cannot choose.
  useEffect(() => {
    if (!open) return;
    setAgentId(undefined);
    void start(undefined);
    return () => abort.current?.abort();
  }, [open, start]);

  const cancel = () => {
    abort.current?.abort();
    callbacks.current.onClose();
  };

  return (
    <Modal
      open={open}
      onCancel={cancel}
      title={
        <span className="flex items-center gap-2">
          <AimOutlined style={{ color: palette.primary }} /> Capture web element
        </span>
      }
      footer={
        stage.name === 'choose-agent' ? (
          <>
            <Button onClick={cancel}>Cancel</Button>
            <Button type="primary" disabled={agentId === undefined} onClick={() => void start(agentId)}>
              Start capture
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
          <Button danger onClick={cancel}>
            Cancel
          </Button>
        )
      }
      width={460}
      destroyOnHidden
    >
      {stage.name === 'waiting' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Spin indicator={<LoadingOutlined style={{ fontSize: 28, color: palette.primary }} spin />} />
          <div style={{ fontWeight: 600, color: palette.textStrong, fontSize: 15 }}>
            <ChromeOutlined /> Switch to Chrome and click the element
          </div>
          <div style={{ color: palette.textMuted, fontSize: 13, maxWidth: 360 }}>
            Open the page in another tab or window. Elements are highlighted as you move the mouse; press Esc in the page to cancel.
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
          description="The Task1 Agent must run on this computer and the Task1 Element Capture extension must be installed in Chrome."
          className="my-2"
        />
      )}
    </Modal>
  );
}
