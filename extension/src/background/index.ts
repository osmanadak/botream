/**
 * Service worker: keeps a WebSocket to the local Botream Agent and runs captures. During a capture
 * the picker is shown in the active tab of every window except the Botream editor itself, and in
 * any tab the user switches to; after a pick the editor tab is brought back to the front.
 */
import type {
  AgentToExtension,
  BackgroundToPicker,
  CapturedElement,
  ExtensionStatus,
  ExtensionToAgent,
  PickedGeometry,
  PickerStartReply,
  PickerToBackground,
  PopupToBackground,
  RecordedStep,
  RecorderFlushReply,
} from '../shared/protocol';
import { AGENT_URL } from '../shared/protocol';
import { t } from '../shared/i18n';
import { chooseTargetTab, previewTab } from './targetTab';
import { isAuthMessage, PairingSession, type PairingStorage, type StoredPairing } from './pairing';
import { extractInPage, type ExtractPageResult } from '../content/extract';

interface ActiveCapture {
  captureId: string;
  /** Tabs where the picker (or recorder) is showing. */
  tabs: Set<number>;
  editorTab?: { tabId: number; windowId: number };
  /** A recording: what the user did so far, and where. */
  recording?: {
    steps: RecordedStep[];
    /** Tab of the last element step and when it happened (a page load right after it is its result, not a navigation). */
    lastStepTab?: number;
    lastStepAt: number;
    /** Current address of each armed tab, for the `open` step of the first action. */
    urls: Map<number, string>;
  };
}

/** A page load this soon after a click or submit is the page they led to, not an address typed in. */
const NAVIGATION_FOLLOWS_MS = 15_000;

const RECONNECT_DELAY_MS = 5000;
/** The agent must finish the pairing step this soon after the connection opened. */
const PAIRING_TIMEOUT_MS = 10_000;
let socket: WebSocket | null = null;
/** Paired and proven: only then does anything go to the agent or come from it. */
let connected = false;
/** The program on the agent's port did not prove it is the agent this browser was paired with. */
let pairingRefused = false;
let capture: ActiveCapture | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

// ─── Agent connection ─────────────────────────────────────────────────

const PAIRING_STORAGE_KEY = 'agentPairing';

/** The pairing with the agent, kept in this browser profile. */
const chromePairingStorage: PairingStorage = {
  async get() {
    const stored = (await chrome.storage.local.get(PAIRING_STORAGE_KEY))[PAIRING_STORAGE_KEY] as StoredPairing | undefined;
    return stored && typeof stored.id === 'string' && typeof stored.key === 'string' ? stored : undefined;
  },
  async set(pairing) {
    if (pairing) await chrome.storage.local.set({ [PAIRING_STORAGE_KEY]: pairing });
    else await chrome.storage.local.remove(PAIRING_STORAGE_KEY);
  },
};

function connect(): void {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(reconnectTimer);
  const ws = new WebSocket(AGENT_URL);
  socket = ws;
  const pairing = new PairingSession(chromePairingStorage);
  let pairingTimer: ReturnType<typeof setTimeout> | undefined;
  ws.onopen = () => {
    pairingTimer = setTimeout(() => ws.close(), PAIRING_TIMEOUT_MS);
    void pairing.hello(chrome.runtime.getManifest().version, navigator.userAgent).then((hello) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(hello));
    });
  };
  ws.onmessage = (event) => {
    let message: AgentToExtension;
    try {
      message = JSON.parse(String(event.data)) as AgentToExtension;
    } catch {
      return; // Ignore malformed messages.
    }
    if (connected && socket === ws) {
      void handleAgentMessage(message);
      return;
    }
    // Before the pairing is proven nothing else is listened to (or sent).
    if (!isAuthMessage(message)) return;
    void pairing.handle(message).then((step) => {
      if (step.reply && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(step.reply));
      if (step.outcome === 'ok') {
        clearTimeout(pairingTimer);
        connected = true;
        pairingRefused = false;
        void updateIndicator();
      } else if (step.outcome === 'refused') {
        clearTimeout(pairingTimer);
        pairingRefused = true;
        ws.close();
        void updateIndicator();
      }
    });
  };
  ws.onclose = () => {
    clearTimeout(pairingTimer);
    if (socket !== ws) return;
    socket = null;
    connected = false;
    if (capture) void stopCapture();
    void updateIndicator();
    reconnectTimer = setTimeout(connect, pairingRefused ? 6 * RECONNECT_DELAY_MS : RECONNECT_DELAY_MS);
  };
  // An error is always followed by close; nothing else to do.
  ws.onerror = () => undefined;
}

function send(message: ExtensionToAgent): void {
  if (connected && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** Forgets the pairing and pairs with the agent that answers now (the popup's Pair again). */
async function pairAgain(): Promise<void> {
  await chromePairingStorage.set(undefined);
  pairingRefused = false;
  const current = socket;
  socket = null;
  connected = false;
  current?.close();
  connect();
}

async function handleAgentMessage(message: AgentToExtension): Promise<void> {
  switch (message.type) {
    case 'ping':
      send({ type: 'pong' });
      break;
    case 'capture:start':
      await startCapture(message.captureId, message.mode === 'record');
      if (message.focus) await showTargetTab(message.captureId, message.url ?? null);
      break;
    case 'capture:cancel':
      if (capture?.captureId === message.captureId) await stopCapture();
      break;
    case 'capture:finish':
      if (capture?.captureId === message.captureId) void finishRecording();
      break;
    case 'extract:preview':
      void previewExtract(message);
      break;
  }
}

// ─── Extract data preview ─────────────────────────────────────────────

/**
 * Reads the wizard's items in the tab showing the page they were clicked in (same address, else
 * the same site): the item count and the first rows, for the editor's live preview.
 */
async function previewExtract(request: Extract<AgentToExtension, { type: 'extract:preview' }>): Promise<void> {
  const { requestId } = request;
  const tab = request.url ? previewTab(await chrome.tabs.query({}), request.url) : undefined;
  if (!tab?.tab.id) {
    send({ type: 'extract:preview:result', requestId, ok: false, message: 'The page is not open in this browser' });
    return;
  }
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.tab.id },
      func: extractInPage,
      args: [{ item: request.item, columns: request.columns, maxRows: request.maxRows }],
    });
    const result = injection?.result as ExtractPageResult | undefined;
    if (!result || result.error) {
      send({ type: 'extract:preview:result', requestId, ok: false, message: result?.error ?? 'The page could not be read' });
      return;
    }
    send({ type: 'extract:preview:result', requestId, ok: true, match: tab.match, count: result.count, rows: result.rows, url: tab.tab.url ?? '', title: tab.tab.title ?? '' });
  } catch (error) {
    // chrome:// pages, the Web Store and PDFs cannot be scripted.
    send({ type: 'extract:preview:result', requestId, ok: false, message: error instanceof Error ? error.message : 'The page could not be read' });
  }
}

// ─── Capture ──────────────────────────────────────────────────────────

async function startCapture(captureId: string, record = false): Promise<void> {
  // Replacing an unfinished capture must not switch to the editor: the agent has just brought
  // the window to capture in to the front.
  if (capture) finish({ status: 'cancelled', message: 'A new capture was started' }, false);
  capture = { captureId, tabs: new Set(), ...(record ? { recording: { steps: [], lastStepAt: 0, urls: new Map() } } : {}) };
  void updateIndicator();
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'], populate: true });
  // The last focused window first, so its tab is armed before the user moves the mouse.
  windows.sort((a, b) => Number(b.focused) - Number(a.focused));
  for (const window of windows) {
    const tab = window.tabs?.find((candidate) => candidate.active);
    if (tab?.id !== undefined) await armTab(tab.id, window.id!);
  }
}

/**
 * Shows the tab to pick in, so the user does not have to look for it (see chooseTargetTab). The
 * agent then brings its window to the front by the reported title (Chrome may not get the focus itself).
 */
async function showTargetTab(captureId: string, url: string | null): Promise<void> {
  const active = capture;
  if (!active || active.captureId !== captureId) return;
  const target = chooseTargetTab(await chrome.tabs.query({}), active.editorTab?.tabId, url);
  if (!target?.id) return;
  try {
    await chrome.tabs.update(target.id, { active: true });
    await chrome.windows.update(target.windowId, { focused: true });
  } catch {
    return; // the tab closed meanwhile
  }
  if (capture !== active) return;
  void armTab(target.id, target.windowId);
  send({ type: 'capture:focused', captureId, title: target.title ?? '' });
}
/** Injects the picker (idempotent) and starts it, unless the tab is the Botream editor. */
async function armTab(tabId: number, windowId: number): Promise<void> {
  const active = capture;
  if (!active || active.tabs.has(tabId) || active.editorTab?.tabId === tabId) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    const start: BackgroundToPicker = active.recording ? { type: 'recorder:start', count: active.recording.steps.length } : { type: 'picker:start' };
    const reply = (await chrome.tabs.sendMessage(tabId, start)) as PickerStartReply | undefined;
    if (capture !== active) return;
    if (reply?.isEditor) active.editorTab = { tabId, windowId };
    else if (reply?.started) active.tabs.add(tabId);
  } catch {
    // chrome:// pages, the Web Store and PDFs cannot be scripted; the user can switch tabs.
  }
}

function finish(
  result:
    | { status: 'captured'; element: CapturedElement }
    | { status: 'recorded'; steps: RecordedStep[] }
    | { status: 'cancelled' | 'failed'; message: string },
  returnToEditor = true,
): void {
  if (!capture) return;
  send({ type: 'capture:result', captureId: capture.captureId, ...result });
  void stopCapture(returnToEditor);
}

// ─── Recording ────────────────────────────────────────────────────────

const ELEMENT_ACTIONS = new Set(['click', 'submit', 'select', 'check', 'uncheck']);

/** The recorder came up in a tab: the first action's page becomes `open`, a later typed address `navigate`. */
function recorderLoaded(tabId: number, url: string): void {
  const recording = capture?.recording;
  if (!recording) return;
  recording.urls.set(tabId, url);
  if (recording.steps.length === 0) return;
  // A load in the tab of the last click/submit soon after it is where that click led: the task's click goes there too.
  const followsAction = recording.lastStepTab === tabId && Date.now() - recording.lastStepAt < NAVIGATION_FOLLOWS_MS;
  const last = recording.steps[recording.steps.length - 1];
  if (followsAction && last && ELEMENT_ACTIONS.has(last.action)) return;
  if (last?.url === url) return;
  recording.steps.push({ action: 'navigate', url, at: Date.now() });
  void updateIndicator();
}

function recorderStep(tabId: number, step: RecordedStep): void {
  const recording = capture?.recording;
  if (!recording) return;
  if (recording.steps.length === 0) {
    recording.steps.push({ action: 'open', url: recording.urls.get(tabId) ?? step.element?.url ?? '', ...(step.at ? { at: step.at - 1 } : {}) });
  }
  const last = recording.steps[recording.steps.length - 1];
  // Typing in the same field again replaces the earlier text.
  if (step.action === 'settext' && last?.action === 'settext' && last.element?.selector === step.element?.selector) recording.steps.pop();
  // A double click arrives after the click it started with.
  if (step.action === 'doubleclick' && last?.action === 'click' && last.element?.selector === step.element?.selector) recording.steps.pop();
  recording.steps.push(step);
  recording.lastStepTab = tabId;
  recording.lastStepAt = Date.now();
  void updateIndicator();
  // Other tabs show the count of the whole recording.
  for (const other of capture?.tabs ?? []) {
    if (other !== tabId) void chrome.tabs.sendMessage(other, { type: 'recorder:count', count: recording.steps.length } satisfies BackgroundToPicker).catch(() => undefined);
  }
}

/** How long the pages get to send what is typed but not recorded yet. */
const FLUSH_TIMEOUT_MS = 1500;

/** Ends the recording: text still in a field of an open page is collected first. */
async function finishRecording(): Promise<void> {
  const active = capture;
  const recording = active?.recording;
  if (!active || !recording) return;
  const flushes = [...active.tabs].map(async (tabId) => {
    try {
      const reply = (await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: 'recorder:flush' } satisfies BackgroundToPicker),
        new Promise((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS)),
      ])) as RecorderFlushReply | undefined;
      return { tabId, steps: reply?.steps ?? [] };
    } catch {
      return { tabId, steps: [] }; // the page is gone
    }
  });
  for (const { tabId, steps } of await Promise.all(flushes)) {
    for (const step of steps) if (capture === active) recorderStep(tabId, step);
  }
  if (capture === active) finish({ status: 'recorded', steps: recording.steps });
}

async function stopCapture(returnToEditor = false): Promise<void> {
  const ended = capture;
  if (!ended) return;
  capture = null;
  void updateIndicator();
  for (const tabId of ended.tabs) {
    void chrome.tabs.sendMessage(tabId, { type: ended.recording ? 'recorder:stop' : 'picker:stop' } satisfies BackgroundToPicker).catch(() => undefined);
  }
  if (returnToEditor && ended.editorTab) {
    await chrome.tabs.update(ended.editorTab.tabId, { active: true }).catch(() => undefined);
    await chrome.windows.update(ended.editorTab.windowId, { focused: true }).catch(() => undefined);
  }
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => void armTab(tabId, windowId));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  // A navigation removes the picker; arm the new page once it has loaded.
  if (!capture || info.status !== 'complete' || !tab.active) return;
  capture.tabs.delete(tabId);
  void armTab(tabId, tab.windowId);
});

// ─── Screenshot ───────────────────────────────────────────────────────

/** Wide enough to recognise the page, small enough to travel through the agent quickly. */
const SCREENSHOT_MAX_WIDTH = 1600;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/**
 * The visible page with the picked element's position (as in Automation Anywhere's capture
 * preview). Without it (restricted page, old picker) the element is sent as it is.
 */
async function withScreenshot(element: CapturedElement, geometry: PickedGeometry | undefined, windowId: number): Promise<CapturedElement> {
  if (!geometry || geometry.viewport.width <= 0) return element;
  try {
    // Give the page a moment to repaint without the picker's highlight.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const png = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    const bitmap = await createImageBitmap(await (await fetch(png)).blob());
    const scale = Math.min(1, SCREENSHOT_MAX_WIDTH / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
    const image = `data:image/jpeg;base64,${toBase64(new Uint8Array(await jpeg.arrayBuffer()))}`;

    // CSS pixels → image pixels (device pixel ratio and scaling included).
    const ratio = width / geometry.viewport.width;
    const x = Math.max(0, Math.round(geometry.rect.x * ratio));
    const y = Math.max(0, Math.round(geometry.rect.y * ratio));
    const highlight = {
      x: Math.min(x, width),
      y: Math.min(y, height),
      width: Math.max(0, Math.min(width - x, Math.round((geometry.rect.width + Math.min(0, geometry.rect.x)) * ratio))),
      height: Math.max(0, Math.min(height - y, Math.round((geometry.rect.height + Math.min(0, geometry.rect.y)) * ratio))),
    };
    return { ...element, screenshot: { image, width, height, highlight } };
  } catch {
    return element;
  }
}

// ─── Messages from the picker and the popup ───────────────────────────

chrome.runtime.onMessage.addListener((message: PickerToBackground | PopupToBackground, sender, reply: (status: ExtensionStatus) => void) => {
  switch (message.type) {
    case 'picker:result':
      if (sender.tab?.id !== undefined && capture?.tabs.has(sender.tab.id)) {
        const active = capture;
        void withScreenshot(message.element, message.geometry, sender.tab.windowId).then((element) => {
          if (capture === active) finish({ status: 'captured', element });
        });
      }
      return false;
    case 'picker:cancel':
      finish({ status: 'cancelled', message: 'Cancelled in the browser' });
      return false;
    case 'recorder:loaded':
      if (sender.tab?.id !== undefined && capture?.tabs.has(sender.tab.id)) recorderLoaded(sender.tab.id, message.url);
      return false;
    case 'recorder:step':
      if (sender.tab?.id !== undefined && capture?.tabs.has(sender.tab.id)) recorderStep(sender.tab.id, message.step);
      return false;
    case 'recorder:finish':
      void finishRecording();
      return false;
    case 'reconnect':
      connect();
      return false;
    case 'pair-again':
      void pairAgain();
      return false;
    case 'status':
      reply({ agentConnected: connected, capturing: capture !== null, recording: capture?.recording !== undefined, pairingRefused: !connected && pairingRefused });
      return false;
  }
  return false;
});

// ─── Indicator and lifetime ───────────────────────────────────────────

async function updateIndicator(): Promise<void> {
  const recording = capture?.recording;
  await chrome.action.setBadgeBackgroundColor({ color: recording ? '#dc2626' : capture ? '#42525f' : '#dc2626' });
  await chrome.action.setBadgeText({ text: recording ? `REC${recording.steps.length > 0 ? ` ${recording.steps.length}` : ''}` : capture ? t('PICK') : connected ? '' : '!' });
  await chrome.action.setTitle({
    title: recording
      ? recording.steps.length === 1
        ? t('Botream: recording (1 step)')
        : t('Botream: recording ({count} steps)', { count: recording.steps.length })
      : capture
        ? t('Botream: click an element to capture it')
        : connected
          ? t('Botream Element Capture: connected to the agent')
          : pairingRefused
            ? t('Botream Element Capture: not the paired agent')
            : t('Botream Element Capture: agent not running'),
  });
}

// The agent pings every 20 s, which keeps this worker alive while connected; the alarm brings
// it back to reconnect after Chrome has stopped it.
chrome.alarms.create('reconnect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'reconnect' && !connected) connect();
});
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();
void updateIndicator();
