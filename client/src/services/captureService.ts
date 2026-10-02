import {
  PATH_PICK_TIMEOUT_SECONDS,
  WEB_CAPTURE_TIMEOUT_SECONDS,
  pickPathResultSchema,
  captureImageDtoSchema,
  capturedDesktopElementSchema,
  type CaptureImageDto,
  capturedRegionSchema,
  capturedWebElementSchema,
  directoryListingSchema,
  openWindowListSchema,
  type CaptureKind,
  type CaptureWindow,
  type DirectoryListing,
  type OpenWindow,
  type CapturedDesktopElement,
  type CapturedRegion,
  type CapturedWebElement,
} from '@task1/shared';
import { httpClient } from './httpClient';

/** What each capture kind returns: an element, or for `region` the marked screen area. */
export interface CapturedElements {
  web: CapturedWebElement;
  desktop: CapturedDesktopElement;
  region: CapturedRegion;
}

export type CaptureOutcome<K extends CaptureKind> =
  | { status: 'captured'; element: CapturedElements[K] }
  | { status: 'cancelled' | 'failed'; message?: string };

export type WebCaptureOutcome = CaptureOutcome<'web'>;

const ELEMENT_SCHEMAS = { web: capturedWebElementSchema, desktop: capturedDesktopElementSchema, region: capturedRegionSchema } as const;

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
  ): Promise<CaptureOutcome<K>> {
    const { data } = await httpClient.post<{ status: string; element?: unknown; message?: string | null }>(
      `/captures/${kind}`,
      { ...(agentId === undefined ? {} : { agentId }), ...(window ? { window } : {}), ...(browserUrl ? { browserUrl } : {}), ...(point ? { point } : {}) },
      { signal, timeout: (WEB_CAPTURE_TIMEOUT_SECONDS + 15) * 1000 },
    );
    if (data.status === 'captured') {
      return { status: 'captured', element: ELEMENT_SCHEMAS[kind].parse(data.element) as CapturedElements[K] };
    }
    return { status: data.status === 'failed' ? 'failed' : 'cancelled', message: data.message ?? undefined };
  },
};