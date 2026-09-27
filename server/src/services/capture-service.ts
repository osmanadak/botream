import { randomUUID } from 'node:crypto';
import {
  CAPTURE_EVENTS,
  WEB_CAPTURE_TIMEOUT_SECONDS,
  type CaptureKind,
  type CaptureWindow,
  type CapturedDesktopElement,
  type CapturedWebElement,
  type DesktopCaptureResultPayload,
  type DirectoryListing,
  type ListFilesQuery,
  type OpenWindow,
  type WebCaptureResultPayload,
  directoryListingSchema,
  openWindowListSchema,
} from '@task1/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';

interface CapturedElements {
  web: CapturedWebElement;
  desktop: CapturedDesktopElement;
}

export type CaptureOutcome<K extends CaptureKind> =
  | { status: 'captured'; element: CapturedElements[K] }
  | { status: 'cancelled' | 'failed'; message?: string };

export type WebCaptureOutcome = CaptureOutcome<'web'>;
export type DesktopCaptureOutcome = CaptureOutcome<'desktop'>;

const EVENTS: Record<CaptureKind, { start: string; cancel: string }> = {
  web: { start: CAPTURE_EVENTS.webStart, cancel: CAPTURE_EVENTS.webCancel },
  desktop: { start: CAPTURE_EVENTS.desktopStart, cancel: CAPTURE_EVENTS.desktopCancel },
};

interface PendingCapture {
  kind: CaptureKind;
  agentId: number;
  finish: (outcome: CaptureOutcome<CaptureKind>) => void;
}

/**
 * Element captures in flight (web through the Chrome extension, desktop through the agent's
 * picker). The REST request that starts a capture waits for the outcome, so the editor gets the
 * element as the response; closing the request cancels the capture.
 */
export class CaptureService {
  private readonly pending = new Map<string, PendingCapture>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly timeoutMs = WEB_CAPTURE_TIMEOUT_SECONDS * 1000,
  ) {}

  captureWebElement(agentId: number | undefined, aborted: AbortSignal, window?: CaptureWindow): Promise<WebCaptureOutcome> {
    return this.capture('web', agentId, aborted, window);
  }

  captureDesktopElement(agentId: number | undefined, aborted: AbortSignal, window?: CaptureWindow): Promise<DesktopCaptureOutcome> {
    return this.capture('desktop', agentId, aborted, window);
  }

  /** The titled windows open on the agent machine (for choosing a window variable). */
  async listWindows(agentId: number | undefined): Promise<OpenWindow[]> {
    const reply = await this.askAgent(agentId, CAPTURE_EVENTS.windowsList, {});
    const parsed = openWindowListSchema.safeParse((reply as { windows?: unknown }).windows);
    if (!parsed.success) throw AppError.conflict('The agent sent an invalid window list');
    return parsed.data;
  }

  /** A folder (or the drives) on the agent machine, for choosing a file or folder path. */
  async listFiles(query: ListFilesQuery): Promise<DirectoryListing> {
    const reply = await this.askAgent(query.agentId, CAPTURE_EVENTS.filesList, { path: query.path ?? '', type: query.type });
    const parsed = directoryListingSchema.safeParse(reply);
    if (!parsed.success) throw AppError.conflict('The agent sent an invalid folder listing');
    return parsed.data;
  }

  /** Sends a request to the agent; a `{ reason }` reply becomes a 409 with that message. */
  private async askAgent(agentId: number | undefined, event: string, payload: object): Promise<object> {
    const agent = await this.pickAgent(agentId);
    const reply = await this.hub.requestFromAgent(agent, event, payload);
    if (typeof reply !== 'object' || reply === null) throw AppError.conflict('The agent did not respond');
    const { reason } = reply as { reason?: unknown };
    if (typeof reason === 'string') throw AppError.conflict(reason);
    return reply;
  }

  /** From the agent; ignored unless that agent owns a capture of this kind with this id. */
  handleResult(kind: CaptureKind, agentId: number, payload: WebCaptureResultPayload | DesktopCaptureResultPayload): void {
    const capture = this.pending.get(payload.captureId);
    if (!capture || capture.agentId !== agentId || capture.kind !== kind) return;
    if (payload.status === 'captured') {
      if (payload.element) capture.finish({ status: 'captured', element: payload.element });
      else capture.finish({ status: 'failed', message: 'The agent reported a capture without an element' });
      return;
    }
    capture.finish({ status: payload.status, ...(payload.message ? { message: payload.message } : {}) });
  }

  private async capture<K extends CaptureKind>(
    kind: K,
    agentId: number | undefined,
    aborted: AbortSignal,
    window: CaptureWindow | undefined,
  ): Promise<CaptureOutcome<K>> {
    const agent = await this.pickAgent(agentId);
    const captureId = randomUUID();
    const events = EVENTS[kind];

    const outcome = new Promise<CaptureOutcome<K>>((resolve) => {
      const finish = (result: CaptureOutcome<CaptureKind>) => {
        if (!this.pending.delete(captureId)) return;
        clearTimeout(timer);
        aborted.removeEventListener('abort', onAbort);
        resolve(result as CaptureOutcome<K>);
      };
      const cancelOnAgent = (message: string) => {
        this.hub.emitToAgent(agent, events.cancel, { captureId });
        finish({ status: 'cancelled', message });
      };
      const timer = setTimeout(() => cancelOnAgent('No element was picked in time'), this.timeoutMs);
      const onAbort = () => cancelOnAgent('Cancelled in the editor');
      aborted.addEventListener('abort', onAbort, { once: true });
      this.pending.set(captureId, { kind, agentId: agent, finish });
    });

    // The agent brings the window to the front first (older agents ignore it).
    const reply = await this.hub.requestFromAgent(agent, events.start, { captureId, ...(window ? { window } : {}) });
    const accepted = typeof reply === 'object' && reply !== null && (reply as { accepted?: unknown }).accepted === true;
    if (!accepted) {
      this.pending.get(captureId)?.finish({ status: 'failed' });
      const reason = typeof reply === 'object' && reply !== null ? (reply as { reason?: unknown }).reason : undefined;
      throw AppError.conflict(typeof reason === 'string' ? reason : 'The agent did not respond');
    }
    if (aborted.aborted) this.pending.get(captureId)?.finish({ status: 'cancelled' });
    return outcome;
  }

  /** The requested agent, or the only online approved one. */
  private async pickAgent(agentId: number | undefined): Promise<number> {
    if (agentId !== undefined) {
      const agent = await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } });
      if (!agent) throw AppError.notFound('Agent not found');
      if (agent.approvalStatus !== 'Approved') throw AppError.conflict(`Agent '${agent.name}' is not approved`);
      if (!this.hub.isAgentConnected(agentId)) throw AppError.conflict(`Agent '${agent.name}' is offline`);
      return agentId;
    }
    const connected = this.hub.connectedAgentIds();
    const online = (
      await this.prisma.agent.findMany({ where: { id: { in: connected }, isActive: true, approvalStatus: 'Approved' }, select: { id: true } })
    ).map((agent) => agent.id);
    if (online.length === 1) return online[0]!;
    throw AppError.conflict(online.length === 0 ? 'No agent is online' : 'Several agents are online: choose the one on your computer');
  }
}
