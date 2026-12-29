import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, App, Button, Modal, Radio, Select, Spin, Tag, Tooltip } from 'antd';
import { AimOutlined, BorderOutlined, ChromeOutlined, DesktopOutlined, LoadingOutlined, PictureOutlined } from '@ant-design/icons';
import { isBrowserUiElement, type CaptureKind, type CaptureWindow, type CapturedDesktopElement, type CapturedRegion, type CapturedWebElement, type DesktopTechnology, type WebCaptureElement, type WebTechnology } from '@botream/shared';
import { useAgents } from '@/hooks/useExecutions';
import { rememberComputerAgent, usePreselectComputerAgent } from '@/hooks/useComputerAgent';
import { technologyLabel, webTechnologyLabel } from './captureTechnology';
import { t } from '@/i18n';
import { captureService, type CapturedElements } from '@/services/captureService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';

type Stage<K extends CaptureKind> =
  | { name: 'choose-agent' }
  | { name: 'waiting' }
  | { name: 'error'; message: string }
  | { name: 'choose-locator'; element: CapturedElements[K]; options: LocatorOption[] };

/** One selectable way to find the captured element (see withLocator). */
interface LocatorOption {
  key: string;
  label: string;
  value: string;
  unique: boolean;
}

const TEXTS: Record<CaptureKind, { title: string; icon: ReactNode; instruction: string; hint: string; requirement: string }> = {
  web: {
    title: t('Capture web element'),
    icon: <ChromeOutlined />,
    instruction: t('Switch to Chrome and click the element'),
    hint: t('Open the page in another tab or window. Elements are highlighted as you move the mouse; press Esc in the page to cancel.'),
    requirement: t('The Botream Agent must run on this computer and the Botream Element Capture extension must be installed in Chrome.'),
  },
  desktop: {
    title: t('Capture desktop element'),
    icon: <DesktopOutlined />,
    instruction: t('Switch to the application and click the element'),
    hint: t('Elements are highlighted as you move the mouse. The click is not passed to the application. Esc or a right-click cancels.'),
    requirement: t('The Botream Agent tray app must run on this computer.'),
  },
  region: {
    title: t('Mark the area to watch'),
    icon: <BorderOutlined />,
    instruction: t('Drag a rectangle around the area on the screen'),
    hint: t('The screen is dimmed; hold the left mouse button and drag over the part that changes (a status text, a progress area...). Esc or a right-click cancels.'),
    requirement: t('The Botream Agent tray app must run on this computer.'),
  },
};

function describeRegion(region: CapturedRegion): string {
  const window = region.window ? region.window.title || region.window.processName : undefined;
  if (region.width === 1 && region.height === 1) {
    return window !== undefined
      ? t('the point {x}, {y} in {window}', { x: region.x, y: region.y, window })
      : t('the point {x}, {y} on the screen', { x: region.x, y: region.y });
  }
  return window !== undefined
    ? t('a {width} × {height} area in {window}', { width: region.width, height: region.height, window })
    : t('a {width} × {height} area on the screen', { width: region.width, height: region.height });
}

const DESKTOP_LABELS: Record<CapturedDesktopElement['by'], string> = {
  automationid: 'AutomationId',
  name: t('Name'),
  classname: t('Class name'),
  xpath: 'XPath',
};

function describe(kind: CaptureKind, element: CapturedElements[CaptureKind]): string {
  if (kind === 'region') return describeRegion(element as CapturedRegion);
  if (kind === 'web' && !isBrowserUiElement(element as WebCaptureElement)) {
    const { tagName, text } = element as CapturedWebElement;
    return `<${tagName}>${text ? ` "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : ''}`;
  }
  const { controlType, name, window } = element as CapturedDesktopElement;
  return t('{element} in {window}', {
    element: `${controlType}${name ? ` "${name.length > 40 ? `${name.slice(0, 40)}…` : name}"` : ''}`,
    window: window.title || window.processName,
  });
}

/** The locators the user can choose from; empty when the agent/extension sent only one. */
function locatorOptions(kind: CaptureKind, element: CapturedElements[CaptureKind]): LocatorOption[] {
  if (kind === 'region') return [];
  if (kind === 'web' && !isBrowserUiElement(element as WebCaptureElement)) {
    const candidates = (element as CapturedWebElement).candidates ?? [];
    return candidates.map((candidate) => ({ key: candidate.selector, label: candidate.label, value: candidate.selector, unique: candidate.unique }));
  }
  const candidates = (element as CapturedDesktopElement).candidates ?? [];
  return candidates.map((candidate) => ({
    key: `${candidate.by}:${candidate.target}`,
    label: DESKTOP_LABELS[candidate.by],
    value: candidate.target,
    unique: candidate.unique,
  }));
}

/** The element with the chosen locator as its recommended one. */
function withLocator<K extends CaptureKind>(kind: K, element: CapturedElements[K], key: string): CapturedElements[K] {
  if (kind === 'region') return element;
  if (kind === 'web' && !isBrowserUiElement(element as WebCaptureElement)) return { ...(element as CapturedWebElement), selector: key } as CapturedElements[K];
  const desktop = element as CapturedDesktopElement;
  const chosen = desktop.candidates?.find((candidate) => `${candidate.by}:${candidate.target}` === key);
  return (chosen ? { ...desktop, by: chosen.by, target: chosen.target } : desktop) as CapturedElements[K];
}

interface ElementCaptureModalProps<K extends CaptureKind> {
  kind: K;
  open: boolean;
  /** The command's --window, brought to the front when the capture starts. */
  window?: CaptureWindow;
  /** Web capture without --window: the --browser page's address; the browser shows that tab. */
  browserUrl?: string;
  /** Region capture of a single point (a click instead of a drag): the result is a 1 × 1 area. */
  point?: boolean;
  /** Region capture that also keeps a picture of the area (image --image): the result has its imageId. */
  picture?: boolean;
  /** Point capture in SAP GUI (sap --id): the result has the SAP component under the point. */
  sap?: boolean;
  /**
   * The command's --technology, chosen next to the Capture button (the picker takes every click
   * once it runs). Desktop: the UI technology the agent inspects elements with. Web (capture
   * --dompath only): auto also takes the browser's own windows, uia only those.
   */
  technology?: DesktopTechnology | WebTechnology;
  /** The picked element, and the agent chosen for the capture when there were several (for follow-up requests). */
  onPick: (element: CapturedElements[K], agentId?: number) => void;
  onClose: () => void;
}

const BROWSER_UI_TEXTS: (typeof TEXTS)['web'] = {
  title: t('Capture web element'),
  icon: <ChromeOutlined />,
  instruction: t('Click the element in the browser window or its dialog'),
  hint: t("UI Automation: for the browser's own windows and dialogs (file chooser, alerts, the address bar). Elements are highlighted as you move the mouse. Esc or a right-click cancels."),
  requirement: t('The Botream Agent tray app must run on this computer.'),
};

const PICTURE_TEXTS: (typeof TEXTS)['region'] = {
  title: t('Capture the picture'),
  icon: <PictureOutlined />,
  instruction: t('Drag a rectangle around the picture on the screen'),
  hint: t('The screen is dimmed; drag around the button, icon or logo the task should find (just the thing itself, little background). Esc or a right-click cancels.'),
  requirement: t('The Botream Agent tray app must run on this computer.'),
};

const SAP_TEXTS: (typeof TEXTS)['region'] = {
  title: t('Capture the SAP component'),
  icon: <AimOutlined />,
  instruction: t('Click the field, button or table in the SAP window'),
  hint: t('The screen is dimmed; click the component in an open SAP GUI window. Its scripting id is filled in. SAP GUI scripting must be switched on. Esc or a right-click cancels.'),
  requirement: t('The Botream Agent tray app and SAP GUI must run on this computer.'),
};

const POINT_TEXTS: (typeof TEXTS)['region'] = {
  title: t('Pick the point on the screen'),
  icon: <AimOutlined />,
  instruction: t('Click the point on the screen'),
  hint: t('The screen is dimmed; click where the mouse action should happen. With a --window the position is counted from that window. Esc or a right-click cancels.'),
  requirement: t('The Botream Agent tray app must run on this computer.'),
};

/**
 * Runs an element capture on the agent of this computer: in Chrome through the Botream extension
 * (web) or with the agent's desktop picker (desktop). The picked element comes back here, and
 * when several locators were found the user chooses the one to use.
 */
export function ElementCaptureModal<K extends CaptureKind>({
  kind,
  open,
  window,
  browserUrl,
  point = false,
  picture = false,
  sap = false,
  technology,
  onPick,
  onClose,
}: ElementCaptureModalProps<K>) {
  const { message, modal } = App.useApp();
  const { data: agents = [], isPending: agentsLoading } = useAgents(open);
  const online = agents.filter((agent) => agent.status !== 'Offline');
  const [stage, setStage] = useState<Stage<K>>({ name: 'waiting' });
  const [agentId, setAgentId] = useState<number | undefined>();
  const [chosen, setChosen] = useState<string>('');
  usePreselectComputerAgent(stage.name === 'choose-agent', agents, agentId, setAgentId);
  const abort = useRef<AbortController | null>(null);
  /** The agent the running capture was started on (undefined: the server chose the only one). */
  const captureAgent = useRef<number | undefined>(undefined);
  // Parents pass new callbacks (and window objects) on every render; the running capture must not restart because of that.
  const callbacks = useRef({ onPick, onClose, window, browserUrl, point, picture, sap, technology });
  callbacks.current = { onPick, onClose, window, browserUrl, point, picture, sap, technology };
  const texts = kind === 'web' && technology === 'uia' ? BROWSER_UI_TEXTS : kind === 'region' && sap ? SAP_TEXTS : kind === 'region' && point ? POINT_TEXTS : kind === 'region' && picture ? PICTURE_TEXTS : TEXTS[kind];

  const finish = useCallback(
    (element: CapturedElements[K]) => {
      const { onPick, onClose } = callbacks.current;
      onPick(element, captureAgent.current);
      message.success(t('Captured {element}', { element: describe(kind, element) }));
      onClose();
    },
    [kind, message],
  );

  const start = useCallback(
    async (chosenAgentId: number | undefined) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      captureAgent.current = chosenAgentId;
      setStage({ name: 'waiting' });
      try {
        const outcome = await captureService.capture(
          kind,
          chosenAgentId,
          controller.signal,
          callbacks.current.window,
          callbacks.current.browserUrl,
          callbacks.current.point,
          callbacks.current.picture,
          callbacks.current.sap,
          kind === 'desktop' || kind === 'web' ? callbacks.current.technology : undefined,
        );
        if (controller.signal.aborted) return;
        if (outcome.status === 'captured') {
          rememberComputerAgent(chosenAgentId);
          const options = locatorOptions(kind, outcome.element);
          // With object properties the choice is made in the properties table instead.
          const hasProperties = 'properties' in outcome.element && (outcome.element.properties?.length ?? 0) > 0;
          if (options.length > 1 && !hasProperties) {
            setChosen(options[0]!.key);
            setStage({ name: 'choose-locator', element: outcome.element, options });
          } else {
            finish(outcome.element);
          }
        } else if (outcome.status === 'cancelled') {
          message.info(outcome.message ?? t('Capture cancelled'));
          callbacks.current.onClose();
        } else {
          setStage({ name: 'error', message: outcome.message ?? t('The capture failed') });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) setStage({ name: 'choose-agent' });
        else setStage({ name: 'error', message: getErrorMessage(error, t('The capture could not start')) });
      }
    },
    [kind, message, finish],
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

  /** "Cancel the capture?", asked when Esc is pressed while waiting for the pick. */
  const confirming = useRef<{ destroy: () => void } | null>(null);
  const confirmCancel = () => {
    if (confirming.current) return;
    confirming.current = modal.confirm({
      title: t('Cancel the capture?'),
      content: t('Nothing has been captured yet. Are you sure you want to cancel the capture?'),
      okText: t('Cancel capture'),
      okButtonProps: { danger: true },
      cancelText: t('Keep capturing'),
      autoFocusButton: 'ok',
      onOk: cancel,
      afterClose: () => {
        confirming.current = null;
      },
    });
  };
  // A pick (or failure) while asking closes the question.
  const waiting = open && stage.name === 'waiting';
  useEffect(() => {
    if (waiting) return;
    confirming.current?.destroy();
    confirming.current = null;
  }, [waiting]);
  useEffect(() => () => confirming.current?.destroy(), []);

  const footer =
    stage.name === 'choose-agent' ? (
      <>
        <Button onClick={cancel}>{t('Cancel')}</Button>
        <Button type="primary" disabled={agentId === undefined} onClick={() => void start(agentId)}>
          {t('Start capture')}
        </Button>
      </>
    ) : stage.name === 'error' ? (
      <>
        <Button onClick={cancel}>{t('Close')}</Button>
        <Button type="primary" onClick={() => void start(agentId)}>
          {t('Try again')}
        </Button>
      </>
    ) : stage.name === 'choose-locator' ? (
      <>
        <Button onClick={() => void start(agentId)}>{t('Capture again')}</Button>
        <Button type="primary" onClick={() => finish(withLocator(kind, stage.element, chosen))}>
          {t('Use selected')}
        </Button>
      </>
    ) : (
      <Button danger onClick={cancel}>
        {t('Cancel')}
      </Button>
    );

  return (
    <Modal
      open={open}
      // Esc while waiting asks first; the close button and the Cancel button cancel right away.
      onCancel={(event) => (stage.name === 'waiting' && 'key' in event ? confirmCancel() : cancel())}
      title={
        <span className="flex items-center gap-2">
          <AimOutlined style={{ color: palette.primary }} /> {texts.title}
        </span>
      }
      footer={footer}
      width={stage.name === 'choose-locator' ? 640 : 460}
      destroyOnHidden
    >
      {stage.name === 'waiting' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Spin indicator={<LoadingOutlined style={{ fontSize: 28, color: palette.primary }} spin />} />
          <div style={{ fontWeight: 600, color: palette.textStrong, fontSize: 15 }}>
            {texts.icon} {texts.instruction}
          </div>
          <div style={{ color: palette.textMuted, fontSize: 13, maxWidth: 360 }}>{texts.hint}</div>
          {kind === 'web' && technology === 'auto' && (
            <div style={{ color: palette.textMuted, fontSize: 13, maxWidth: 360 }}>{t("The browser's own dialogs and windows (file chooser, alerts) are captured with UI Automation when clicked.")}</div>
          )}
          {kind === 'desktop' && <Tag className="m-0">{t('Technology: {technology}', { technology: technologyLabel(technology === 'uia3' || technology === 'uia2' ? technology : 'auto') })}</Tag>}
          {kind === 'web' && technology !== undefined && (
            <Tag className="m-0">{t('Technology: {technology}', { technology: webTechnologyLabel(technology === 'html' || technology === 'uia' ? technology : 'auto') })}</Tag>
          )}
        </div>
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
      {stage.name === 'choose-locator' && (
        <div className="py-1">
          <div style={{ color: palette.textMuted, marginBottom: 12 }}>
            {t('Captured {element}. Choose how the task finds it:', { element: describe(kind, stage.element) })}
          </div>
          <Radio.Group className="flex w-full flex-col gap-1" value={chosen} onChange={(event) => setChosen(event.target.value as string)}>
            {stage.options.map((option, index) => (
              <Radio
                key={option.key}
                value={option.key}
                className="m-0 w-full rounded-lg px-2 py-1.5"
                style={{ background: chosen === option.key ? palette.primarySoft : undefined }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-28 shrink-0" style={{ color: palette.textStrong, fontWeight: 500 }}>
                    {option.label}
                  </span>
                  <Tooltip title={option.value} placement="topLeft">
                    <code className="min-w-0 truncate" style={{ fontSize: 12, color: palette.textMuted, maxWidth: 380 }}>
                      {option.value}
                    </code>
                  </Tooltip>
                  {index === 0 && <Tag color="blue">{t('Recommended')}</Tag>}
                  {!option.unique && <Tag color="warning">{t('Not unique')}</Tag>}
                </div>
              </Radio>
            ))}
          </Radio.Group>
        </div>
      )}
      {stage.name === 'error' && <Alert type="warning" showIcon message={stage.message} description={texts.requirement} className="my-2" />}
    </Modal>
  );
}
