import {
  WEB_CAPTURE_TIMEOUT_SECONDS,
  capturedDesktopElementSchema,
  capturedWebElementSchema,
  directoryListingSchema,
  openWindowListSchema,
  type CaptureKind,
  type CaptureWindow,
  type DirectoryListing,
  type OpenWindow,
  type CapturedDesktopElement,
  type CapturedWebElement,
} from '@task1/shared';
import { httpClient } from './httpClient';

interface CapturedElements {
  web: CapturedWebElement;
  desktop: CapturedDesktopElement;
}

export type CaptureOutcome<K extends CaptureKind> =
  | { status: 'captured'; element: CapturedElements[K] }
  | { status: 'cancelled' | 'failed'; message?: string };

export type WebCaptureOutcome = CaptureOutcome<'web'>;

const ELEMENT_SCHEMAS = { web: capturedWebElementSchema, desktop: capturedDesktopElementSchema } as const;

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

  /** Resolves when the user has picked an element (in Chrome or on the desktop), cancelled, or the time is up. */
  async capture<K extends CaptureKind>(kind: K, agentId: number | undefined, signal: AbortSignal, window?: CaptureWindow): Promise<CaptureOutcome<K>> {
    const { data } = await httpClient.post<{ status: string; element?: unknown; message?: string | null }>(
      `/captures/${kind}`,
      { ...(agentId === undefined ? {} : { agentId }), ...(window ? { window } : {}) },
      { signal, timeout: (WEB_CAPTURE_TIMEOUT_SECONDS + 15) * 1000 },
    );
    if (data.status === 'captured') {
      return { status: 'captured', element: ELEMENT_SCHEMAS[kind].parse(data.element) as CapturedElements[K] };
    }
    return { status: data.status === 'failed' ? 'failed' : 'cancelled', message: data.message ?? undefined };
  },
};