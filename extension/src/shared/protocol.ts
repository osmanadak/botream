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
  /** Object properties (same shape as elementPropertySchema). */
  properties: { name: string; value: string; use: boolean }[];
  /** Page screenshot with the element marked, added by the service worker. */
  screenshot?: CaptureScreenshot;
}

/** Same shape as captureScreenshotUploadSchema in @task1/shared. */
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

// ─── Agent ↔ extension (WebSocket, JSON) ─────────────────────────────

export type AgentToExtension =
  | { type: 'ping' }
  /** focus: show the tab to pick in (the one at url, else the last used); the agent then brings its window forward. */
  | { type: 'capture:start'; captureId: string; focus?: boolean; url?: string | null }
  | { type: 'capture:cancel'; captureId: string };

export type ExtensionToAgent =
  | { type: 'hello'; version: string; browser: string }
  | { type: 'pong' }
  /** The tab shown for the capture; the agent brings the browser window with this title to the front. */
  | { type: 'capture:focused'; captureId: string; title: string }
  | { type: 'capture:result'; captureId: string; status: 'captured'; element: CapturedElement }
  | { type: 'capture:result'; captureId: string; status: 'cancelled' | 'failed'; message: string };

// ─── Background ↔ picker / popup (chrome.runtime messages) ───────────

export type BackgroundToPicker = { type: 'picker:start' } | { type: 'picker:stop' };

/** Reply to picker:start. The Task1 editor itself never shows the picker. */
export interface PickerStartReply {
  started: boolean;
  isEditor: boolean;
}

export type PickerToBackground = { type: 'picker:result'; element: CapturedElement; geometry?: PickedGeometry } | { type: 'picker:cancel' };

export type PopupToBackground = { type: 'status' } | { type: 'reconnect' };

export interface ExtensionStatus {
  agentConnected: boolean;
  capturing: boolean;
}

/** The Task1 web editor marks its pages with this meta tag. */
export const EDITOR_MARKER = 'meta[name="task1-editor"]';
