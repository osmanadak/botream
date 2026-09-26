import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, App, Button, Modal, Select, Spin } from 'antd';
import { AimOutlined, ChromeOutlined, DesktopOutlined, LoadingOutlined } from '@ant-design/icons';
import type { CaptureKind, CapturedDesktopElement, CapturedWebElement } from '@task1/shared';
import { useAgents } from '@/hooks/useExecutions';
import { captureService } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';

type Stage = { name: 'choose-agent' } | { name: 'waiting' } | { name: 'error'; message: string };

interface CapturedElements {
  web: CapturedWebElement;
  desktop: CapturedDesktopElement;
}

const TEXTS: Record<CaptureKind, { title: string; icon: ReactNode; instruction: string; hint: string; requirement: string }> = {
  web: {
    title: 'Capture web element',
    icon: <ChromeOutlined />,
    instruction: 'Switch to Chrome and click the element',
    hint: 'Open the page in another tab or window. Elements are highlighted as you move the mouse; press Esc in the page to cancel.',
    requirement: 'The Task1 Agent must run on this computer and the Task1 Element Capture extension must be installed in Chrome.',
  },
  desktop: {
    title: 'Capture desktop element',
    icon: <DesktopOutlined />,
    instruction: 'Switch to the application and click the element',
    hint: 'Elements are highlighted as you move the mouse. The click is not passed to the application. Esc or a right-click cancels.',
    requirement: 'The Task1 Agent tray app must run on this computer.',
  },
};

function describe(kind: CaptureKind, element: CapturedWebElement | CapturedDesktopElement): string {
  if (kind === 'web') {
    const { tagName, text } = element as CapturedWebElement;
    return `<${tagName}>${text ? ` "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : ''}`;
  }
  const { controlType, name, window } = element as CapturedDesktopElement;
  return `${controlType}${name ? ` "${name.length > 40 ? `${name.slice(0, 40)}…` : name}"` : ''} in ${window.title || window.processName}`;
}

interface ElementCaptureModalProps<K extends CaptureKind> {
  kind: K;
  open: boolean;
  onPick: (element: CapturedElements[K]) => void;
  onClose: () => void;
}

/**
 * Runs an element capture on the agent of this computer: in Chrome through the Task1 extension
 * (web) or with the agent's desktop picker (desktop). The picked element comes back here.
 */
export function ElementCaptureModal<K extends CaptureKind>({ kind, open, onPick, onClose }: ElementCaptureModalProps<K>) {
  const { message } = App.useApp();
  const { data: agents = [], isPending: agentsLoading } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [stage, setStage] = useState<Stage>({ name: 'waiting' });
  const [agentId, setAgentId] = useState<number | undefined>();
  const abort = useRef<AbortController | null>(null);
  // Parents pass new callbacks on every render; the running capture must not restart because of that.
  const callbacks = useRef({ onPick, onClose });
  callbacks.current = { onPick, onClose };
  const texts = TEXTS[kind];

  const start = useCallback(
    async (chosenAgentId: number | undefined) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setStage({ name: 'waiting' });
      try {
        const outcome = await captureService.capture(kind, chosenAgentId, controller.signal);
        if (controller.signal.aborted) return;
        const { onPick, onClose } = callbacks.current;
        if (outcome.status === 'captured') {
          onPick(outcome.element);
          message.success(`Captured ${describe(kind, outcome.element)}`);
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
    [kind, message],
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
          <AimOutlined style={{ color: palette.primary }} /> {texts.title}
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
            {texts.icon} {texts.instruction}
          </div>
          <div style={{ color: palette.textMuted, fontSize: 13, maxWidth: 360 }}>{texts.hint}</div>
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
      {stage.name === 'error' && <Alert type="warning" showIcon message={stage.message} description={texts.requirement} className="my-2" />}
    </Modal>
  );
}
