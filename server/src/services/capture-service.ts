import { randomUUID } from 'node:crypto';
import { CAPTURE_EVENTS, WEB_CAPTURE_TIMEOUT_SECONDS, type WebCaptureResultPayload } from '@task1/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';

export type WebCaptureOutcome = Omit<WebCaptureResultPayload, 'captureId'>;

interface PendingCapture {
  agentId: number;
  finish: (outcome: WebCaptureOutcome) => void;
}

/**
 * Element captures in flight. The REST request that starts a capture waits for the outcome, so
 * the IDE gets the selector as the response; closing the request cancels the capture.
 */
export class CaptureService {
  private readonly pending = new Map<string, PendingCapture>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly timeoutMs = WEB_CAPTURE_TIMEOUT_SECONDS * 1000,
  ) {}

  async captureWebElement(agentId: number | undefined, aborted: AbortSignal): Promise<WebCaptureOutcome> {
    const agent = await this.pickAgent(agentId);
    const captureId = randomUUID();

    const outcome = new Promise<WebCaptureOutcome>((resolve) => {
      const finish = (result: WebCaptureOutcome) => {
        if (!this.pending.delete(captureId)) return;
        clearTimeout(timer);
        aborted.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const cancelOnAgent = (message: string) => {
        this.hub.emitToAgent(agent, CAPTURE_EVENTS.webCancel, { captureId });
        finish({ status: 'cancelled', message });
      };
      const timer = setTimeout(() => cancelOnAgent('No element was picked in time'), this.timeoutMs);
      const onAbort = () => cancelOnAgent('Cancelled in the editor');
      aborted.addEventListener('abort', onAbort, { once: true });
      this.pending.set(captureId, { agentId: agent, finish });
    });

    const reply = await this.hub.requestFromAgent(agent, CAPTURE_EVENTS.webStart, { captureId });
    const accepted = typeof reply === 'object' && reply !== null && (reply as { accepted?: unknown }).accepted === true;
    if (!accepted) {
      this.pending.get(captureId)?.finish({ status: 'failed' });
      const reason = typeof reply === 'object' && reply !== null ? (reply as { reason?: unknown }).reason : undefined;
      throw AppError.conflict(typeof reason === 'string' ? reason : 'The agent did not respond');
    }
    if (aborted.aborted) this.pending.get(captureId)?.finish({ status: 'cancelled' });
    return outcome;
  }

  /** From the agent; ignored unless that agent owns the capture. */
  handleResult(agentId: number, payload: WebCaptureResultPayload): void {
    const capture = this.pending.get(payload.captureId);
    if (!capture || capture.agentId !== agentId) return;
    capture.finish({
      status: payload.status,
      ...(payload.element ? { element: payload.element } : {}),
      ...(payload.message ? { message: payload.message } : {}),
    });
  }

  /** The requested agent, or the only online one. */
  private async pickAgent(agentId: number | undefined): Promise<number> {
    if (agentId !== undefined) {
      const agent = await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } });
      if (!agent) throw AppError.notFound('Agent not found');
      if (!this.hub.isAgentConnected(agentId)) throw AppError.conflict(`Agent '${agent.name}' is offline`);
      return agentId;
    }
    const online = this.hub.connectedAgentIds();
    if (online.length === 1) return online[0]!;
    throw AppError.conflict(online.length === 0 ? 'No agent is online' : 'Several agents are online: choose the one on your computer');
  }
}
