import { z } from 'zod';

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
});
export type StartWebCaptureRequest = z.input<typeof startWebCaptureRequestSchema>;

// ─── Web recording ────────────────────────────────────────────────────

/** What the recorder notes while the user works in the browser; each becomes a command. */
export const RECORDED_WEB_ACTIONS = ['open', 'navigate', 'click', 'settext', 'select', 'check', 'uncheck', 'submit'] as const;
export type RecordedWebAction = (typeof RECORDED_WEB_ACTIONS)[number];

export const recordedWebStepSchema = z.object({
  action: z.enum(RECORDED_WEB_ACTIONS),
  /** open/navigate: the page address. */
  url: z.string().max(2000).optional(),
  /** settext: the text typed; select: the chosen option's text. */
  value: z.string().max(4000).optional(),
  /** Element actions: the element as a capture gives it (without a screenshot). */
  element: capturedWebElementSchema.omit({ screenshot: true }).optional(),
  /** A password field: the value was not recorded. */
  secret: z.boolean().optional(),
});
export type RecordedWebStep = z.infer<typeof recordedWebStepSchema>;

export const webCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  /** `recorded`: a recording ended (Stop in the page or the editor); `steps` holds what was done. */
  status: z.enum(['captured', 'recorded', 'cancelled', 'failed']),
  // .NET agents send null for absent values.
  element: agentCapturedWebElementSchema.nullish(),
  steps: z.array(recordedWebStepSchema).max(1000).nullish(),
  message: z.string().max(500).nullish(),
});
export type WebCaptureResultPayload = z.infer<typeof webCaptureResultPayloadSchema>;

/** What `POST /captures/record/web` answers. */
export const webRecordingResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('recorded'), steps: z.array(recordedWebStepSchema) }),
  z.object({ status: z.enum(['cancelled', 'failed']), message: z.string().nullish() }),
]);
export type WebRecordingResult = z.infer<typeof webRecordingResultSchema>;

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
});
export type CapturedDesktopElement = z.infer<typeof capturedDesktopElementSchema>;
const agentCapturedDesktopElementSchema = capturedDesktopElementSchema.extend({ screenshot: captureScreenshotUploadSchema.nullish() });

export const desktopCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  status: z.enum(['captured', 'cancelled', 'failed']),
  element: agentCapturedDesktopElementSchema.nullish(),
  message: z.string().max(500).nullish(),
});
export type DesktopCaptureResultPayload = z.infer<typeof desktopCaptureResultPayloadSchema>;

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