import { WEB_CAPTURE_TIMEOUT_SECONDS, capturedWebElementSchema, type CapturedWebElement } from '@task1/shared';
import { httpClient } from './httpClient';

export type WebCaptureOutcome =
  | { status: 'captured'; element: CapturedWebElement }
  | { status: 'cancelled' | 'failed'; message?: string };

export const captureService = {
  /** Resolves when the user has picked an element in Chrome, cancelled, or the time is up. */
  async captureWebElement(agentId: number | undefined, signal: AbortSignal): Promise<WebCaptureOutcome> {
    const { data } = await httpClient.post<{ status: string; element?: unknown; message?: string }>(
      '/captures/web',
      agentId === undefined ? {} : { agentId },
      { signal, timeout: (WEB_CAPTURE_TIMEOUT_SECONDS + 15) * 1000 },
    );
    if (data.status === 'captured') return { status: 'captured', element: capturedWebElementSchema.parse(data.element) };
    return { status: data.status === 'failed' ? 'failed' : 'cancelled', message: data.message };
  },
};
