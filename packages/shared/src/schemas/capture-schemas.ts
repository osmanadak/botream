import { z } from 'zod';
import type { DesktopTechnology, WebTechnology } from '../dsl/command-definitions.js';

/** --technology values of desktop elements and of web elements, for the capture request. */
const CAPTURE_TECHNOLOGIES = ['auto', 'uia3', 'uia2', 'html', 'uia'] as const satisfies readonly (DesktopTechnology | WebTechnology)[];

/**
 * Web element capture: IDE → server (REST, waits) → agent (`capture:web:start`) → Chrome
 * extension → agent → server (`capture:web:result`) → IDE.
 */
export const CAPTURE_EVENTS = {
  /** Server → agent: let the user pick an element in the browser (ack: accepted or reason). */
  webStart: 'capture:web:start',
  /** Server → agent: the IDE gave up (cancel button, closed page, timeout). */
  webCancel: 'capture:web:cancel',
  /** Agent → server: the picked element, or why nothing was picked (a recording: its steps). */
  webResult: 'capture:web:result',
  /** Server → agent: the user clicked Stop in the editor; the browser sends the steps recorded so far. */
  recordFinish: 'capture:record:finish',
  /** Server → agent: show the desktop element picker (ack: accepted or reason). */
  desktopStart: 'capture:desktop:start',
  desktopCancel: 'capture:desktop:cancel',
  desktopResult: 'capture:desktop:result',
  /** Server → agent: let the user drag a rectangle on the screen (wait --type:screenchange). */
  regionStart: 'capture:region:start',
  regionCancel: 'capture:region:cancel',
  regionResult: 'capture:region:result',
  /** Server → agent (ack: { windows }): the titled top-level windows open on the agent machine. */
  windowsList: 'windows:list',
  /** Server → agent ({ path, type }; ack: a directory listing or { reason }): browse the agent's disk. */
  filesList: 'files:list',
  /**
   * Server → agent ({ type, newFile, initialPath }; ack: { path } — null when cancelled — or
   * { reason }): the tray app shows the Windows Open / Save / folder dialog on its desktop.
   */
  pathPick: 'path:pick',
  /**
   * Server → agent ({ url, item, columns, maxRows }; ack: a {@link WebExtractPreview} or { reason }):
   * reads the items of the Extract data wizard in the open page (a task's browser or, through the
   * extension, the user's Chrome), for the item count and the first rows.
   */
  webPreview: 'capture:web:preview',
} as const;

/** How long the IDE waits for the user to answer the Windows dialog on the agent machine. */
export const PATH_PICK_TIMEOUT_SECONDS = 300;

/** web and desktop capture elements; region marks an area of the screen. */
export type CaptureKind = 'web' | 'desktop' | 'region';

/** How long the IDE waits for the user to pick an element. */
export const WEB_CAPTURE_TIMEOUT_SECONDS = 120;
/** How long a web recording may run before it is stopped by itself. */
export const WEB_RECORD_TIMEOUT_SECONDS = 30 * 60;

/** One way to find a captured web element again, offered for the user to choose. */
export const webSelectorCandidateSchema = z.object({
  /** What the selector is based on: id, attribute, text, class, css path, relative XPath, DOM XPath. */
  kind: z.enum(['id', 'attribute', 'text', 'class', 'csspath', 'xpath', 'domxpath']),
  label: z.string().max(100),
  selector: z.string().min(1).max(4000),
  /** Matches exactly the captured element on the page (at capture time). */
  unique: z.boolean(),
});
export type WebSelectorCandidate = z.infer<typeof webSelectorCandidateSchema>;

/** One object property of a captured element; `use` marks the ones checked by default. */
export const elementPropertySchema = z.object({
  name: z.string().min(1).max(100),
  value: z.string().max(4000),
  use: z.boolean(),
});

const rectSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});

/** Agent → server: the page or window at capture time, with where the element is in it (image pixels). */
export const captureScreenshotUploadSchema = z.object({
  /** `data:image/jpeg;base64,...` or `data:image/png;base64,...` */
  image: z.string().max(12 * 1024 * 1024).regex(/^data:image\/(jpeg|png);base64,/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  highlight: rectSchema,
});
export type CaptureScreenshotUpload = z.infer<typeof captureScreenshotUploadSchema>;

/** Server → IDE: the stored screenshot (GET /captures/images/:id). */
export const captureScreenshotSchema = z.object({
  imageId: z.string().min(1).max(100),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  highlight: rectSchema,
});
export type CaptureScreenshot = z.infer<typeof captureScreenshotSchema>;

/** Metadata of a stored capture screenshot. */
export const captureImageDtoSchema = captureScreenshotSchema.extend({ createdAt: z.string() });
export type CaptureImageDto = z.infer<typeof captureImageDtoSchema>;

export const capturedWebElementSchema = z.object({
  /** The recommended selector for --dompath (CSS when it is unique and stable, otherwise XPath). */
  selector: z.string().min(1).max(4000),
  css: z.string().max(4000),
  xpath: z.string().max(4000),
  tagName: z.string().max(100),
  /** Visible text, trimmed and shortened (helps recognise the element). */
  text: z.string().max(200),
  url: z.string().max(2000),
  pageTitle: z.string().max(500),
  /** Every selector found, recommended first; always includes the full DOM XPath. Older extensions omit it. */
  candidates: z.array(webSelectorCandidateSchema).max(20).optional(),
  /** Object properties, in table order (older extensions omit them). */
  properties: z.array(elementPropertySchema).max(100).optional(),
  screenshot: captureScreenshotSchema.nullish(),
});
export type CapturedWebElement = z.infer<typeof capturedWebElementSchema>;
/** As the agent sends it: the screenshot still as image data. */
const agentCapturedWebElementSchema = capturedWebElementSchema.extend({ screenshot: captureScreenshotUploadSchema.nullish() });

/** The window the capture is for (from the command's --window variable); the agent brings it to the front. */
export const captureWindowSchema = z.object({
  title: z.string().max(500).optional(),
  path: z.string().max(1000).optional(),
});
export type CaptureWindow = z.infer<typeof captureWindowSchema>;

/** Body of POST /captures/web and /captures/desktop. */
export const startWebCaptureRequestSchema = z.object({
  /** Omitted: the only online agent (several online agents require a choice). */
  agentId: z.number().int().positive().optional(),
  window: captureWindowSchema.optional(),
  /**
   * Web capture for a --browser page: the address it was opened with. Without --window the
   * browser tab showing it (or the last used one) is brought to the front.
   */
  browserUrl: z.string().max(2000).optional(),
  /** Region capture: a single click picks a point (sent as a 1 × 1 area) instead of a drag marking an area. */
  point: z.boolean().optional(),
  /** Region capture: also take a picture of the area (`image --image`); the result carries its `imageId`. */
  picture: z.boolean().optional(),
  /** Point capture in SAP GUI (`sap --id`): the result carries the SAP component under the point. */
  sap: z.boolean().optional(),
  /**
   * Desktop capture: the UI technology elements are inspected with (auto when omitted). Web
   * capture (capture --dompath): auto also captures the browser's own windows with UI Automation,
   * uia only those (omitted: page elements only, as for anchors and conditions).
   */
  technology: z.enum(CAPTURE_TECHNOLOGIES).optional(),
});
export type StartWebCaptureRequest = z.input<typeof startWebCaptureRequestSchema>;

// ─── Extract data wizard: live preview ───────────────────────────────

/** Rows the wizard's preview shows. */
export const WEB_EXTRACT_PREVIEW_ROWS = 5;

/** Body of POST /captures/web/preview: read the items in the page open at `url`. */
export const webExtractPreviewRequestSchema = z.object({
  agentId: z.number().int().positive().optional(),
  /** The page the items were clicked in (from the captures). */
  url: z.string().max(2000).optional(),
  /** Selector matching every item (--dompath). */
  item: z.string().min(1).max(4000),
  /** Columns as in --columns (may be empty: only the count). */
  columns: z
    .array(z.object({ name: z.string().max(100), path: z.string().max(4000), read: z.string().max(100) }))
    .max(50)
    .default([]),
  maxRows: z.number().int().min(0).max(50).default(WEB_EXTRACT_PREVIEW_ROWS),
});
export type WebExtractPreviewRequest = z.input<typeof webExtractPreviewRequestSchema>;

/** What the preview found: the number of items and the first rows (one cell per column). */
export const webExtractPreviewSchema = z.object({
  count: z.number().int().nonnegative(),
  rows: z.array(z.array(z.string())).max(50),
  /** The page that was read. */
  url: z.string().max(4000).nullish(),
  title: z.string().max(1000).nullish(),
});
export type WebExtractPreview = z.infer<typeof webExtractPreviewSchema>;

// ─── Desktop ──────────────────────────────────────────────────────────

export const DESKTOP_LOCATORS = ['automationid', 'name', 'classname', 'xpath'] as const;

/** The top-level window that contains a captured desktop element. */
export const capturedWindowSchema = z.object({
  title: z.string().max(500),
  /** Executable, e.g. C:\\Windows\\notepad.exe; null for store apps and elevated processes. */
  path: z.string().max(1000).nullish(),
  processName: z.string().max(260),
});

/** One way to find a captured desktop element again (desktop --by/--target). */
export const desktopLocatorCandidateSchema = z.object({
  by: z.enum(DESKTOP_LOCATORS),
  target: z.string().min(1).max(2000),
  /** Matches exactly the captured element within its window (at capture time). */
  unique: z.boolean(),
});
export type DesktopLocatorCandidate = z.infer<typeof desktopLocatorCandidateSchema>;

export const capturedDesktopElementSchema = z.object({
  /** Recommended locator for desktop --by/--target (unique within the window). */
  by: z.enum(DESKTOP_LOCATORS),
  target: z.string().min(1).max(2000),
  automationId: z.string().max(500),
  name: z.string().max(500),
  className: z.string().max(500),
  controlType: z.string().max(100),
  window: capturedWindowSchema,
  /** Every locator found, recommended first; always includes the XPath. Older agents omit it. */
  candidates: z.array(desktopLocatorCandidateSchema).max(10).optional(),
  /** Object properties, in table order (older agents omit them). */
  properties: z.array(elementPropertySchema).max(100).nullish(),
  screenshot: captureScreenshotSchema.nullish(),
  /** The UI technology the element was read with (older agents omit it: UI Automation 3). */
  technology: z.enum(['uia3', 'uia2']).nullish(),
});
export type CapturedDesktopElement = z.infer<typeof capturedDesktopElementSchema>;
const agentCapturedDesktopElementSchema = capturedDesktopElementSchema.extend({ screenshot: captureScreenshotUploadSchema.nullish() });

/**
 * A web capture's element in the browser's own windows (a dialog, the file chooser…), read with
 * UI Automation: a desktop element, marked so the editor stores it as capture --technology:uia.
 */
export const capturedBrowserUiElementSchema = capturedDesktopElementSchema.extend({ browserUi: z.literal(true) });
export type CapturedBrowserUiElement = z.infer<typeof capturedBrowserUiElementSchema>;

/** What a web element capture (POST /captures/web) gives: a page element, or with auto/uia one of the browser's own windows. */
export const webCaptureElementSchema = z.union([capturedBrowserUiElementSchema, capturedWebElementSchema]);
export type WebCaptureElement = z.infer<typeof webCaptureElementSchema>;

export function isBrowserUiElement(element: WebCaptureElement): element is CapturedBrowserUiElement {
  return 'browserUi' in element && element.browserUi === true;
}

export const desktopCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  status: z.enum(['captured', 'cancelled', 'failed']),
  element: agentCapturedDesktopElementSchema.nullish(),
  message: z.string().max(500).nullish(),
});
export type DesktopCaptureResultPayload = z.infer<typeof desktopCaptureResultPayloadSchema>;

// ─── Recording (browser and desktop) ─────────────────────────────────

/**
 * What the recorder notes while the user works; each becomes a command. In the browser (the
 * extension): pages, clicks, text, choices, submits and keys. On the desktop (the agent): clicks
 * on UI Automation elements, what is typed, the mouse wheel and drags.
 */
export const RECORDED_ACTIONS = ['open', 'navigate', 'click', 'doubleclick', 'rightclick', 'settext', 'select', 'check', 'uncheck', 'submit', 'keys', 'scroll', 'drag'] as const;
export type RecordedAction = (typeof RECORDED_ACTIONS)[number];
/** @deprecated Use RECORDED_ACTIONS. */
export const RECORDED_WEB_ACTIONS = RECORDED_ACTIONS;
export type RecordedWebAction = RecordedAction;

export const recordedStepSchema = z.object({
  action: z.enum(RECORDED_ACTIONS),
  /** Where it happened; steps of older extensions have none (the browser). */
  source: z.enum(['web', 'desktop']).nullish(),
  /** When it happened (ms since 1970), to put browser and desktop steps in order. */
  at: z.number().nullish(),
  /** open/navigate: the page address. */
  url: z.string().max(2000).nullish(),
  /** settext: the text typed; select: the chosen option's text. */
  value: z.string().max(4000).nullish(),
  /** keys: what was typed, in sendkeys syntax (text, [ENTER], [CTRL+C], [[ for a literal [). */
  keys: z.string().max(4000).nullish(),
  /** Browser element actions: the element as a capture gives it (without a screenshot). */
  element: capturedWebElementSchema.omit({ screenshot: true }).nullish(),
  /** Desktop element actions: the element as a desktop capture gives it (without a screenshot). */
  desktopElement: capturedDesktopElementSchema.omit({ screenshot: true }).nullish(),
  /** Desktop steps: the window they happened in (keys go to it, positions are counted from its corner). */
  window: capturedWindowSchema.nullish(),
  /** scroll: where the wheel turned; drag: where the button went down (pixels from the window's top-left corner). */
  x: z.number().int().nullish(),
  y: z.number().int().nullish(),
  /** drag: where the button was released (pixels from the window's top-left corner). */
  tox: z.number().int().nullish(),
  toy: z.number().int().nullish(),
  /** scroll: wheel notches, positive up, negative down. */
  amount: z.number().nullish(),
  /** A password field: the value (or the keys) was not recorded. */
  secret: z.boolean().nullish(),
  /** Browser element actions inside an iframe: the frame, as --frame takes it (outer >> inner). */
  frame: z.string().max(1000).nullish(),
  /**
   * How the typed value is worked out when the task runs (AI exploration), e.g. "today minus 2
   * days as dd.MM.yyyy": the recorded value is only what it was this time.
   */
  valueRule: z.string().max(300).nullish(),
  /**
   * Element steps: the page or window when it happened, with the element marked (stored by the
   * server like a capture's screenshot; the command gets it as --image). Older recorders send none.
   */
  screenshot: captureScreenshotSchema.nullish(),
});
export type RecordedStep = z.infer<typeof recordedStepSchema>;
/** As the agent sends it: the screenshot still as image data. */
const agentRecordedStepSchema = recordedStepSchema.extend({ screenshot: captureScreenshotUploadSchema.nullish() });
export type AgentRecordedStep = z.infer<typeof agentRecordedStepSchema>;
/** @deprecated Use recordedStepSchema. */
export const recordedWebStepSchema = recordedStepSchema;
export type RecordedWebStep = RecordedStep;

/** How many steps one recording may have. */
export const MAX_RECORDED_STEPS = 2000;

export const webCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  /** `recorded`: a recording ended (Stop in the page, on the desktop or in the editor); `steps` holds what was done. */
  status: z.enum(['captured', 'recorded', 'cancelled', 'failed']),
  // .NET agents send null for absent values.
  element: agentCapturedWebElementSchema.nullish(),
  /** Captured with auto in the browser's own windows (agents with WEB_TECHNOLOGY_CAPABILITY): a desktop element instead of `element`. */
  desktopElement: agentCapturedDesktopElementSchema.nullish(),
  steps: z.array(agentRecordedStepSchema).max(MAX_RECORDED_STEPS).nullish(),
  message: z.string().max(500).nullish(),
});
export type WebCaptureResultPayload = z.infer<typeof webCaptureResultPayloadSchema>;

/** What `POST /captures/record/web` answers. */
export const webRecordingResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('recorded'), steps: z.array(recordedStepSchema) }),
  z.object({ status: z.enum(['cancelled', 'failed']), message: z.string().nullish() }),
]);
export type WebRecordingResult = z.infer<typeof webRecordingResultSchema>;
// ─── Screen area (wait --type:screenchange) ──────────────────────────

const pixelRectSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

/**
 * An area the user marked on the agent's screen, in pixels. x/y are relative to `window` when
 * there is one (the command's --window, or the window under the area), else to the screen.
 */
export const capturedRegionSchema = pixelRectSchema.extend({
  /** The same area on the screen. */
  screen: pixelRectSchema,
  window: capturedWindowSchema.nullish(),
  /** `command`: the command's --window; `detected`: the window under the area. */
  windowSource: z.enum(['command', 'detected']).nullish(),
  /** Agent → server: the area's picture when one was asked for (a PNG data URL); stored by the server. */
  picture: z.string().max(12 * 1024 * 1024).regex(/^data:image\/(png|jpeg);base64,/).nullish(),
  /** Server → IDE: the stored picture (`GET /captures/images/:id`), for `image --image:<id>`. */
  imageId: z.string().max(100).nullish(),
  /** A SAP GUI component under the picked point (`sap` capture): its scripting id, type and text. */
  sapElement: z.object({ id: z.string().max(1000), type: z.string().max(100), text: z.string().max(1000) }).nullish(),
});
export type CapturedRegion = z.infer<typeof capturedRegionSchema>;

export const regionCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  status: z.enum(['captured', 'cancelled', 'failed']),
  region: capturedRegionSchema.nullish(),
  message: z.string().max(500).nullish(),
});
export type RegionCaptureResultPayload = z.infer<typeof regionCaptureResultPayloadSchema>;
// ─── Open windows (for choosing a window variable) ────────────────────

export const openWindowSchema = z.object({
  title: z.string().max(500),
  /** Executable path; null for store apps and elevated processes. */
  path: z.string().max(1000).nullish(),
  processName: z.string().max(260),
});
export type OpenWindow = z.infer<typeof openWindowSchema>;
export const openWindowListSchema = z.array(openWindowSchema);

export const listWindowsQuerySchema = z.object({
  agentId: z.coerce.number().int().positive().optional(),
});

// ─── Agent file system (for the Browse button of path params) ────────

export const listFilesQuerySchema = z.object({
  agentId: z.coerce.number().int().positive().optional(),
  /** Folder to list; empty lists the drives. */
  path: z.string().max(1000).optional(),
  /** `folder` lists folders only. */
  type: z.enum(['file', 'folder']).default('file'),
});
export type ListFilesQuery = z.infer<typeof listFilesQuerySchema>;

/** Body of POST /captures/path: choose a path with the Windows dialog on the agent machine. */
export const pickPathRequestSchema = z.object({
  agentId: z.number().int().positive().optional(),
  type: z.enum(['file', 'folder']).default('file'),
  /** The command writes the file: a Save dialog, where a new name can be typed. */
  newFile: z.boolean().default(false),
  /** Where the dialog starts (the current value of the field). */
  initialPath: z.string().max(1000).optional(),
});
export type PickPathRequest = z.input<typeof pickPathRequestSchema>;

/** `path` is null when the user cancelled the dialog. */
export const pickPathResultSchema = z.object({ path: z.string().max(1000).nullable() });
export type PickPathResult = z.infer<typeof pickPathResultSchema>;

export const fileEntrySchema = z.object({
  name: z.string().max(260),
  path: z.string().max(1000),
  kind: z.enum(['drive', 'folder', 'file']),
  /** Bytes; files only. */
  size: z.number().nonnegative().nullish(),
  /** ISO date of the last change; not for drives. */
  modified: z.string().nullish(),
});
export type FileEntry = z.infer<typeof fileEntrySchema>;

export const directoryListingSchema = z.object({
  /** The listed folder; null for the list of drives. */
  path: z.string().max(1000).nullable(),
  /** Folder above; null at a drive root (whose parent is the list of drives) and for the drives. */
  parent: z.string().max(1000).nullable(),
  entries: z.array(fileEntrySchema),
  /** True when the folder had more entries than the agent sends. */
  truncated: z.boolean().default(false),
});
export type DirectoryListing = z.infer<typeof directoryListingSchema>;