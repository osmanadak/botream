/** Port of the Task1 Agent's local WebSocket (Task1.Agent.Hosting WebCaptureBridge.Port). */
export const AGENT_PORT = 17311;
export const AGENT_URL = `ws://127.0.0.1:${AGENT_PORT}/`;

/** Same shape as webSelectorCandidateSchema in @task1/shared. */
export interface SelectorCandidate {
  kind: 'id' | 'attribute' | 'text' | 'class' | 'csspath' | 'xpath' | 'domxpath';
  label: string;
  selector: string;
  unique: boolean;
}

/** Same shape as capturedWebElementSchema in @task1/shared. */
export interface CapturedElement {
  selector: string;
  css: string;
  xpath: string;
  tagName: string;
  text: string;
  url: string;
  pageTitle: string;
  candidates: SelectorCandidate[];
}

// ─── Agent ↔ extension (WebSocket, JSON) ─────────────────────────────

export type AgentToExtension =
  | { type: 'ping' }
  | { type: 'capture:start'; captureId: string }
  | { type: 'capture:cancel'; captureId: string };

export type ExtensionToAgent =
  | { type: 'hello'; version: string; browser: string }
  | { type: 'pong' }
  | { type: 'capture:result'; captureId: string; status: 'captured'; element: CapturedElement }
  | { type: 'capture:result'; captureId: string; status: 'cancelled' | 'failed'; message: string };

// ─── Background ↔ picker / popup (chrome.runtime messages) ───────────

export type BackgroundToPicker = { type: 'picker:start' } | { type: 'picker:stop' };

/** Reply to picker:start. The Task1 editor itself never shows the picker. */
export interface PickerStartReply {
  started: boolean;
  isEditor: boolean;
}

export type PickerToBackground = { type: 'picker:result'; element: CapturedElement } | { type: 'picker:cancel' };

export type PopupToBackground = { type: 'status' } | { type: 'reconnect' };

export interface ExtensionStatus {
  agentConnected: boolean;
  capturing: boolean;
}

/** The Task1 web editor marks its pages with this meta tag. */
export const EDITOR_MARKER = 'meta[name="task1-editor"]';
