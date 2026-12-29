import {
  PATH_PICK_TIMEOUT_SECONDS,
  WEB_CAPTURE_TIMEOUT_SECONDS,
  WEB_RECORD_TIMEOUT_SECONDS,
  pickPathResultSchema,
  webRecordingResultSchema,
  type WebRecordingResult,
  captureImageDtoSchema,
  capturedDesktopElementSchema,
  type CaptureImageDto,
  capturedRegionSchema,
  webCaptureElementSchema,
  directoryListingSchema,
  openWindowListSchema,
  type CaptureKind,
  type CaptureWindow,
  type DesktopTechnology,
  type DirectoryListing,
  type OpenWindow,
  type CapturedDesktopElement,
  type CapturedRegion,
  type WebCaptureElement,
  type WebTechnology,
  webExtractPreviewSchema,
  type WebExtractPreview,
  type WebExtractPreviewRequest,
} from '@botream/shared';
import { httpClient } from './httpClient';

/** What each capture kind returns: an element, or for `region` the marked screen area. */
export interface CapturedElements {
  web: WebCaptureElement;
  desktop: CapturedDesktopElement;
  region: CapturedRegion;
}

export type CaptureOutcome<K extends CaptureKind> =
  | { status: 'captured'; element: CapturedElements[K] }
  | { status: 'cancelled' | 'failed'; message?: string };

export type WebCaptureOutcome = CaptureOutcome<'web'>;

const ELEMENT_SCHEMAS = { web: webCaptureElementSchema, desktop: capturedDesktopElementSchema, region: capturedRegionSchema } as const;

export const captureService = {
  /** Titled windows open on the agent machine. */
  async listWindows(agentId: number | undefined): Promise<OpenWindow[]> {
    const { data } = await httpClient.get<unknown>('/captures/windows', { params: agentId === undefined ? {} : { agentId } });
    return openWindowListSchema.parse(data);
  },

  /** A folder on the agent machine; an empty path lists the drives. */
  async listFiles(agentId: number | undefined, path: string, type: 'file' | 'folder'): Promise<DirectoryListing> {
    const { data } = await httpClient.get<unknown>('/captures/files', { params: { path, type, ...(agentId === undefined ? {} : { agentId }) } });
    return directoryListingSchema.parse(data);
  },

  /**
   * The Windows Open / Save / folder dialog on the agent machine; resolves when the user answers
   * it (null: cancelled). Rejects when the agent cannot show it (offline, no tray app, older agent).
   */
  async pickPath(
    request: { agentId?: number; type: 'file' | 'folder'; newFile: boolean; initialPath?: string },
    signal: AbortSignal,
  ): Promise<string | null> {
    const { data } = await httpClient.post<unknown>('/captures/path', request, { signal, timeout: (PATH_PICK_TIMEOUT_SECONDS + 15) * 1000 });
    return pickPathResultSchema.parse(data).path;
  },

  /**
   * Records what the user does in Chrome until Stop (in the page banner or `finishRecording`);
   * resolves with the steps. A long request: up to 30 minutes.
   */
  async recordWeb(agentId: number | undefined, signal: AbortSignal, browserUrl?: string): Promise<WebRecordingResult> {
    const { data } = await httpClient.post<unknown>(
      '/captures/record/web',
      { ...(agentId === undefined ? {} : { agentId }), ...(browserUrl ? { browserUrl } : {}) },
      { signal, timeout: (WEB_RECORD_TIMEOUT_SECONDS + 15) * 1000 },
    );
    return webRecordingResultSchema.parse(data);
  },

  /** Stop clicked in the editor: the running `recordWeb` request answers with the steps so far. */
  async finishRecording(agentId: number | undefined): Promise<boolean> {
    const { data } = await httpClient.post<{ stopped: boolean }>('/captures/record/finish', agentId === undefined ? {} : { agentId });
    return data.stopped;
  },

  /**
   * Extract data wizard: how many items the selector finds in the page open at `url` (a task's
   * browser or the user's Chrome), and the first rows of the columns.
   */
  async previewExtract(request: WebExtractPreviewRequest, signal?: AbortSignal): Promise<WebExtractPreview> {
    const { data } = await httpClient.post<unknown>('/captures/web/preview', request, { signal, timeout: 30_000 });
    return webExtractPreviewSchema.parse(data);
  },

  /** Size of a capture screenshot and where the element is in it. */
  async imageInfo(imageId: string): Promise<CaptureImageDto> {
    const { data } = await httpClient.get<unknown>(`/captures/images/${encodeURIComponent(imageId)}/info`);
    return captureImageDtoSchema.parse(data);
  },

  /** A capture screenshot as an object URL (revoke it when done). */
  async imageUrl(imageId: string): Promise<string> {
    const { data } = await httpClient.get<Blob>(`/captures/images/${encodeURIComponent(imageId)}`, { responseType: 'blob' });
    return URL.createObjectURL(data);
  },

  /** Resolves when the user has picked an element (in Chrome or on the desktop), cancelled, or the time is up. */
  async capture<K extends CaptureKind>(
    kind: K,
    agentId: number | undefined,
    signal: AbortSignal,
    window?: CaptureWindow,
    browserUrl?: string,
    point = false,
    picture = false,
    sap = false,
    /**
     * Desktop capture: the UI technology to inspect with (auto when omitted). Web capture of
     * capture --dompath: auto also takes the browser's own windows, uia only those.
     */
    technology?: DesktopTechnology | WebTechnology,
  ): Promise<CaptureOutcome<K>> {
    const { data } = await httpClient.post<{ status: string; element?: unknown; message?: string | null }>(
      `/captures/${kind}`,
      {
        ...(agentId === undefined ? {} : { agentId }),
        ...(window ? { window } : {}),
        ...(browserUrl ? { browserUrl } : {}),
        ...(point ? { point } : {}),
        ...(picture ? { picture } : {}),
        ...(sap ? { sap } : {}),
        // Desktop auto is the default; a web auto asks for the browser's own windows too.
        ...(technology && (technology !== 'auto' || kind === 'web') ? { technology } : {}),
      },
      { signal, timeout: (WEB_CAPTURE_TIMEOUT_SECONDS + 15) * 1000 },
    );
    if (data.status === 'captured') {
      return { status: 'captured', element: ELEMENT_SCHEMAS[kind].parse(data.element) as CapturedElements[K] };
    }
    return { status: data.status === 'failed' ? 'failed' : 'cancelled', message: data.message ?? undefined };
  },
};