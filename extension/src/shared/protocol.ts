/*
 * Messages between the extension and the Botream Agent. The stores give every customer the newest
 * extension whatever their agent's version (extension/store/README.md), so keep them backward
 * compatible: add message types and optional fields, never rename, retype or remove them. Both
 * sides ignore message types they do not know.
 */

/** Port of the Botream Agent's local WebSocket (Botream.Agent.Hosting WebCaptureBridge.Port). */
export const AGENT_PORT = 17311;
export const AGENT_URL = `ws://127.0.0.1:${AGENT_PORT}/`;

/** Same shape as webSelectorCandidateSchema in @botream/shared. */
export interface SelectorCandidate {
  kind: 'id' | 'attribute' | 'text' | 'class' | 'csspath' | 'xpath' | 'domxpath';
  label: string;
  selector: string;
  unique: boolean;
}

/** Same shape as capturedWebElementSchema in @botream/shared. */
export interface CapturedElement {
  selector: string;
  css: string;
  xpath: string;
  tagName: string;
  text: string;
  url: string;
  pageTitle: string;
  candidates: SelectorCandidate[];
  /** Object properties (same shape as elementPropertySchema). */
  properties: { name: string; value: string; use: boolean }[];
  /** Page screenshot with the element marked, added by the service worker. */
  screenshot?: CaptureScreenshot;
}

/** Same shape as captureScreenshotUploadSchema in @botream/shared. */
export interface CaptureScreenshot {
  image: string;
  width: number;
  height: number;
  highlight: { x: number; y: number; width: number; height: number };
}

/** Where the picked element is on the visible page (CSS pixels), for marking it in the screenshot. */
export interface PickedGeometry {
  rect: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
}

/** Same shape as recordedStepSchema in @botream/shared: one thing the user did while recording. */
export interface RecordedStep {
  action: 'open' | 'navigate' | 'click' | 'doubleclick' | 'rightclick' | 'settext' | 'select' | 'check' | 'uncheck' | 'submit' | 'keys' | 'scroll';
  source?: 'web';
  /** When it happened (Date.now()), to order browser steps with the agent's desktop steps. */
  at?: number;
  url?: string;
  value?: string;
  /** keys: what was pressed, in sendkeys syntax ([TAB], [CTRL+A], text; [[ for a literal [). */
  keys?: string;
  /** scroll: wheel notches (positive up); without an element the page itself scrolled. */
  amount?: number;
  element?: CapturedElement;
  /** A password field: the value was not recorded. */
  secret?: boolean;
  /** Element steps: the page when it happened, with the element marked (added by the service worker). */
  screenshot?: CaptureScreenshot;
}

// ─── Agent ↔ extension (WebSocket, JSON) ─────────────────────────────

/**
 * Pairing (before anything else on a connection): the extension's hello carries a nonce and, once
 * paired, its pairing id. A first connection gets `auth:pair` (the key to keep); a paired one gets
 * `auth:challenge` with the agent's proof — HMAC-SHA256(key, "agent|<extension nonce>|<agent nonce>") —
 * and answers `auth:response` with its own — HMAC-SHA256(key, "extension|<agent nonce>|<extension nonce>").
 * `auth:unknown`: this agent never issued that pairing (another program on the port, or another
 * agent); the extension refuses it until the user pairs again. `auth:ok` ends the pairing step.
 */
export type AgentAuthMessage =
  | { type: 'auth:pair'; pairingId: string; key: string }
  | { type: 'auth:challenge'; nonce: string; proof: string }
  | { type: 'auth:unknown' }
  | { type: 'auth:ok' };

export type AgentToExtension =
  | AgentAuthMessage
  | { type: 'ping' }
  /**
   * focus: show the tab to pick in (the one at url, else the last used); the agent then brings its window forward.
   * mode record: note everything the user does (clicks, text, pages) until Stop, instead of one pick.
   */
  | { type: 'capture:start'; captureId: string; focus?: boolean; url?: string | null; mode?: 'pick' | 'record' }
  | { type: 'capture:cancel'; captureId: string }
  /** Stop clicked in the editor: answer the recording with the steps so far. */
  | { type: 'capture:finish'; captureId: string }
  /** Extract data wizard: read the items in the tab at `url` (count and the first rows). */
  | {
      type: 'extract:preview';
      requestId: string;
      url?: string | null;
      item: string;
      columns: { name: string; path: string; read: string }[];
      maxRows: number;
    };

export type ExtensionToAgent =
  | { type: 'hello'; version: string; browser: string; nonce: string; pairingId?: string }
  | { type: 'auth:response'; proof: string }
  | { type: 'pong' }
  /** The tab shown for the capture; the agent brings the browser window with this title to the front. */
  | { type: 'capture:focused'; captureId: string; title: string }
  | { type: 'capture:result'; captureId: string; status: 'captured'; element: CapturedElement }
  | { type: 'capture:result'; captureId: string; status: 'recorded'; steps: RecordedStep[] }
  | { type: 'capture:result'; captureId: string; status: 'cancelled' | 'failed'; message: string }
  /** The preview's answer; `match` says how the tab was found (the page itself, its site). */
  | { type: 'extract:preview:result'; requestId: string; ok: true; match: 'exact' | 'site'; count: number; rows: string[][]; url: string; title: string }
  | { type: 'extract:preview:result'; requestId: string; ok: false; message: string };

// ─── Background ↔ picker / popup (chrome.runtime messages) ───────────

export type BackgroundToPicker =
  | { type: 'picker:start' }
  | { type: 'picker:stop' }
  /** Start the recorder in this tab; `count` is how many steps the recording has so far (for the banner). */
  | { type: 'recorder:start'; count: number }
  | { type: 'recorder:stop' }
  /** The recording ends: answer with what is still pending (text typed into a field that has not lost the focus yet). */
  | { type: 'recorder:flush' }
  /** The step count changed (a step was recorded in another tab). */
  | { type: 'recorder:count'; count: number };

/** Reply to recorder:flush: the steps the page had not sent yet. */
export interface RecorderFlushReply {
  steps: RecordedStep[];
}

/** Reply to picker:start / recorder:start. The Botream editor itself never shows the picker. */
export interface PickerStartReply {
  started: boolean;
  isEditor: boolean;
}

export type PickerToBackground =
  | { type: 'picker:result'; element: CapturedElement; geometry?: PickedGeometry }
  | { type: 'picker:cancel' }
  /** The recorder is on in a page (first load or after a navigation). */
  | { type: 'recorder:loaded'; url: string }
  /**
   * A recorded step; with `geometry` (an element step) the service worker takes the page's picture
   * and then answers, while the page keeps its recorder frames hidden.
   */
  | { type: 'recorder:step'; step: RecordedStep; geometry?: PickedGeometry }
  /** Stop clicked in the page banner. */
  | { type: 'recorder:finish' };

/** `pair-again`: forget the pairing and pair with the agent that answers now. */
export type PopupToBackground = { type: 'status' } | { type: 'reconnect' } | { type: 'pair-again' };

export interface ExtensionStatus {
  agentConnected: boolean;
  capturing: boolean;
  recording?: boolean;
  /** The program on the agent's port is not the agent this browser was paired with. */
  pairingRefused?: boolean;
}

/** The Botream web editor marks its pages with this meta tag. */
export const EDITOR_MARKER = 'meta[name="task1-editor"]';
