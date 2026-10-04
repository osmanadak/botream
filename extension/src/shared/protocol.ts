/** Port of the Robira Agent's local WebSocket (Task1.Agent.Hosting WebCaptureBridge.Port). */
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

/** Same shape as recordedWebStepSchema in @task1/shared: one thing the user did while recording. */
export interface RecordedStep {
  action: 'open' | 'navigate' | 'click' | 'settext' | 'select' | 'check' | 'uncheck' | 'submit';
  url?: string;
  value?: string;
  element?: CapturedElement;
  /** A password field: the value was not recorded. */
  secret?: boolean;
}

// ─── Agent ↔ extension (WebSocket, JSON) ─────────────────────────────

export type AgentToExtension =
  | { type: 'ping' }
  /**
   * focus: show the tab to pick in (the one at url, else the last used); the agent then brings its window forward.
   * mode record: note everything the user does (clicks, text, pages) until Stop, instead of one pick.
   */
  | { type: 'capture:start'; captureId: string; focus?: boolean; url?: string | null; mode?: 'pick' | 'record' }
  | { type: 'capture:cancel'; captureId: string }
  /** Stop clicked in the editor: answer the recording with the steps so far. */
  | { type: 'capture:finish'; captureId: string };

export type ExtensionToAgent =
  | { type: 'hello'; version: string; browser: string }
  | { type: 'pong' }
  /** The tab shown for the capture; the agent brings the browser window with this title to the front. */
  | { type: 'capture:focused'; captureId: string; title: string }
  | { type: 'capture:result'; captureId: string; status: 'captured'; element: CapturedElement }
  | { type: 'capture:result'; captureId: string; status: 'recorded'; steps: RecordedStep[] }
  | { type: 'capture:result'; captureId: string; status: 'cancelled' | 'failed'; message: string };

// ─── Background ↔ picker / popup (chrome.runtime messages) ───────────

export type BackgroundToPicker =
  | { type: 'picker:start' }
  | { type: 'picker:stop' }
  /** Start the recorder in this tab; `count` is how many steps the recording has so far (for the banner). */
  | { type: 'recorder:start'; count: number }
  | { type: 'recorder:stop' };

/** Reply to picker:start / recorder:start. The Robira editor itself never shows the picker. */
export interface PickerStartReply {
  started: boolean;
  isEditor: boolean;
}

export type PickerToBackground =
  | { type: 'picker:result'; element: CapturedElement; geometry?: PickedGeometry }
  | { type: 'picker:cancel' }
  /** The recorder is on in a page (first load or after a navigation). */
  | { type: 'recorder:loaded'; url: string }
  | { type: 'recorder:step'; step: RecordedStep }
  /** Stop clicked in the page banner. */
  | { type: 'recorder:finish' };

export type PopupToBackground = { type: 'status' } | { type: 'reconnect' };

export interface ExtensionStatus {
  agentConnected: boolean;
  capturing: boolean;
  recording?: boolean;
}

/** The Robira web editor marks its pages with this meta tag. */
export const EDITOR_MARKER = 'meta[name="task1-editor"]';
