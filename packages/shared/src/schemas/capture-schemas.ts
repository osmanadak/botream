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
  /** Agent → server: the picked element, or why nothing was picked. */
  webResult: 'capture:web:result',
  /** Server → agent: show the desktop element picker (ack: accepted or reason). */
  desktopStart: 'capture:desktop:start',
  desktopCancel: 'capture:desktop:cancel',
  desktopResult: 'capture:desktop:result',
  /** Server → agent (ack: { windows }): the titled top-level windows open on the agent machine. */
  windowsList: 'windows:list',
  /** Server → agent ({ path, type }; ack: a directory listing or { reason }): browse the agent's disk. */
  filesList: 'files:list',
} as const;

export type CaptureKind = 'web' | 'desktop';

/** How long the IDE waits for the user to pick an element. */
export const WEB_CAPTURE_TIMEOUT_SECONDS = 120;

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
});
export type CapturedWebElement = z.infer<typeof capturedWebElementSchema>;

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
});
export type StartWebCaptureRequest = z.input<typeof startWebCaptureRequestSchema>;

export const webCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  status: z.enum(['captured', 'cancelled', 'failed']),
  // .NET agents send null for absent values.
  element: capturedWebElementSchema.nullish(),
  message: z.string().max(500).nullish(),
});
export type WebCaptureResultPayload = z.infer<typeof webCaptureResultPayloadSchema>;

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
});
export type CapturedDesktopElement = z.infer<typeof capturedDesktopElementSchema>;

export const desktopCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  status: z.enum(['captured', 'cancelled', 'failed']),
  element: capturedDesktopElementSchema.nullish(),
  message: z.string().max(500).nullish(),
});
export type DesktopCaptureResultPayload = z.infer<typeof desktopCaptureResultPayloadSchema>;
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