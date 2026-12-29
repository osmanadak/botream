import { randomUUID } from 'node:crypto';
import {
  CAPTURE_EVENTS,
  type AgentRecordedStep,
  WEB_CAPTURE_TIMEOUT_SECONDS,
  type CaptureKind,
  type CaptureWindow,
  type CapturedDesktopElement,
  type CapturedRegion,
  type CaptureImageDto,
  type CaptureScreenshot,
  type CaptureScreenshotUpload,
  type DesktopCaptureResultPayload,
  type RegionCaptureResultPayload,
  type DirectoryListing,
  type ListFilesQuery,
  type OpenWindow,
  type WebCaptureResultPayload,
  type PickPathResult,
  type RecordedWebStep,
  type WebRecordingResult,
  PATH_PICK_TIMEOUT_SECONDS,
  WEB_RECORD_TIMEOUT_SECONDS,
  directoryListingSchema,
  openWindowListSchema,
  pickPathResultSchema,
  WEB_EXTRACT_CAPABILITY,
  DESKTOP_TECHNOLOGY_CAPABILITY,
  type DesktopTechnology,
  type WebCaptureElement,
  type WebTechnology,
  webExtractPreviewSchema,
  type WebExtractPreview,
  type WebExtractPreviewRequest,
} from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import { captureRefusal, type AgentUser } from './agent-targets.js';

/** The page may be busy (a large list, a slow site); the agent itself gives up after 15 seconds. */
const WEB_PREVIEW_TIMEOUT_MS = 20_000;

interface CapturedElements {
  web: WebCaptureElement;
  desktop: CapturedDesktopElement;
  region: CapturedRegion;
}

/** `element` holds what was captured: an element, or for `region` the marked area; a recording its steps. */
export type CaptureOutcome<K extends CaptureKind> =
  | { status: 'captured'; element: CapturedElements[K] }
  | { status: 'recorded'; steps: RecordedWebStep[] }
  | { status: 'cancelled' | 'failed'; message?: string };

export type WebCaptureOutcome = CaptureOutcome<'web'>;
export type DesktopCaptureOutcome = CaptureOutcome<'desktop'>;
export type RegionCaptureOutcome = CaptureOutcome<'region'>;

const EVENTS: Record<CaptureKind, { start: string; cancel: string }> = {
  web: { start: CAPTURE_EVENTS.webStart, cancel: CAPTURE_EVENTS.webCancel },
  desktop: { start: CAPTURE_EVENTS.desktopStart, cancel: CAPTURE_EVENTS.desktopCancel },
  region: { start: CAPTURE_EVENTS.regionStart, cancel: CAPTURE_EVENTS.regionCancel },
};

interface PendingCapture {
  kind: CaptureKind;
  agentId: number;
  /** Who started it (owner of the screenshot). */
  userId: number | null;
  /** A web recording (several steps) rather than one element. */
  recording: boolean;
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

  /**
   * `technology` (capture --dompath only): auto also captures the browser's own windows (dialogs,
   * the file chooser) with UI Automation on agents that can (WEB_TECHNOLOGY_CAPABILITY); uia
   * uses the desktop picker. Omitted: page elements only.
   */
  async captureWebElement(
    user: AgentUser,
    agentId: number | undefined,
    aborted: AbortSignal,
    window?: CaptureWindow,
    browserUrl?: string,
    technology?: WebTechnology,
  ): Promise<WebCaptureOutcome> {
    if (technology === 'uia') {
      const outcome = await this.captureDesktopElement(user, agentId, aborted, window);
      return outcome.status === 'captured' ? { status: 'captured', element: { ...outcome.element, browserUi: true } } : outcome;
    }
    return this.capture('web', user, agentId, aborted, window, { ...(browserUrl ? { browserUrl } : {}), ...(technology === 'auto' ? { technology } : {}) });
  }

  /** `technology`: how the agent inspects elements (auto when omitted); older agents only know UI Automation 3. */
  async captureDesktopElement(
    user: AgentUser,
    agentId: number | undefined,
    aborted: AbortSignal,
    window?: CaptureWindow,
    technology: DesktopTechnology = 'auto',
  ): Promise<DesktopCaptureOutcome> {
    const agent = await this.pickAgent(user, agentId);
    if (technology !== 'auto' && !this.hub.agentSupports(agent, DESKTOP_TECHNOLOGY_CAPABILITY)) {
      throw AppError.conflict('Choosing the UI technology needs the current Botream Agent version; capture with Auto or update the agent');
    }
    return this.capture('desktop', user, agent, aborted, window, technology === 'auto' ? {} : { technology });
  }

  /**
   * Records what the user does in the browser (clicks, text, choices, pages) until Stop is
   * clicked in the page or in the editor (`finishRecording`), or the time is up.
   */
  async recordWeb(user: AgentUser, agentId: number | undefined, aborted: AbortSignal, browserUrl?: string): Promise<WebRecordingResult> {
    const outcome = await this.capture('web', user, agentId, aborted, undefined, { mode: 'record', ...(browserUrl ? { browserUrl } : {}) }, {
      timeoutMs: WEB_RECORD_TIMEOUT_SECONDS * 1000,
      recording: true,
    });
    if (outcome.status === 'recorded') return outcome;
    if (outcome.status === 'captured') return { status: 'failed', message: 'The browser answered with an element instead of a recording' };
    return { status: outcome.status, message: outcome.message ?? null };
  }

  /** Stop clicked in the editor: the browser sends the steps so far (through the pending request). Only the person recording (or an agent manager) stops it. */
  async finishRecording(user: AgentUser, agentId: number | undefined): Promise<boolean> {
    const agent = await this.pickAgent(user, agentId);
    const entry = [...this.pending.entries()].find(([, capture]) => capture.recording && capture.agentId === agent && (capture.userId === user.id || user.managesAgents));
    if (!entry) return false;
    this.hub.emitToAgent(agent, CAPTURE_EVENTS.recordFinish, { captureId: entry[0] });
    return true;
  }

  /** The user drags a rectangle on the agent's screen; relative to `window` when given. */
  captureRegion(user: AgentUser, agentId: number | undefined, aborted: AbortSignal, window?: CaptureWindow, point = false, picture = false, sap = false): Promise<RegionCaptureOutcome> {
    return this.capture('region', user, agentId, aborted, window, { ...(point || sap ? { point: true } : {}), ...(picture ? { picture: true } : {}), ...(sap ? { sap: true } : {}) });
  }

  /** The titled windows open on the agent machine (for choosing a window variable). */
  async listWindows(user: AgentUser, agentId: number | undefined): Promise<OpenWindow[]> {
    const reply = await this.askAgent(await this.pickAgent(user, agentId), CAPTURE_EVENTS.windowsList, {});
    const parsed = openWindowListSchema.safeParse((reply as { windows?: unknown }).windows);
    if (!parsed.success) throw AppError.conflict('The agent sent an invalid window list');
    return parsed.data;
  }

  /** A folder (or the drives) on the agent machine, for choosing a file or folder path. */
  async listFiles(user: AgentUser, query: ListFilesQuery): Promise<DirectoryListing> {
    const reply = await this.askAgent(await this.pickAgent(user, query.agentId), CAPTURE_EVENTS.filesList, { path: query.path ?? '', type: query.type });
    const parsed = directoryListingSchema.safeParse(reply);
    if (!parsed.success) throw AppError.conflict('The agent sent an invalid folder listing');
    return parsed.data;
  }

  /**
   * The Windows Open / Save / folder dialog on the agent's desktop; waits until the user answers
   * it. `path` is null when they cancelled.
   */
  async pickPath(user: AgentUser, request: { agentId?: number; type: 'file' | 'folder'; newFile: boolean; initialPath?: string }): Promise<PickPathResult> {
    const { agentId, ...payload } = request;
    const reply = await this.askAgent(await this.pickAgent(user, agentId), CAPTURE_EVENTS.pathPick, payload, PATH_PICK_TIMEOUT_SECONDS * 1000);
    const parsed = pickPathResultSchema.safeParse(reply);
    if (!parsed.success) throw AppError.conflict('The agent sent an invalid answer');
    return parsed.data;
  }

  /**
   * The Extract data wizard's live check: the agent reads the items (count and first rows) in the
   * page at `url` — a browser a task opened, or the user's Chrome through the extension.
   */
  async previewWebExtract(user: AgentUser, request: WebExtractPreviewRequest): Promise<WebExtractPreview> {
    const { agentId, ...payload } = request;
    const agent = await this.pickAgent(user, agentId);
    if (!this.hub.agentSupports(agent, WEB_EXTRACT_CAPABILITY)) {
      throw AppError.conflict('The live preview needs the current Botream Agent version');
    }
    const reply = await this.askAgent(agent, CAPTURE_EVENTS.webPreview, payload, WEB_PREVIEW_TIMEOUT_MS);
    const parsed = webExtractPreviewSchema.safeParse(reply);
    if (!parsed.success) throw AppError.conflict('The agent sent an invalid preview');
    return parsed.data;
  }

  /** Sends a request to the agent (already checked with pickAgent); a `{ reason }` reply becomes a 409 with that message. */
  private async askAgent(agent: number, event: string, payload: object, timeoutMs?: number): Promise<object> {
    const reply = await this.hub.requestFromAgent(agent, event, payload, timeoutMs);
    if (typeof reply !== 'object' || reply === null) throw AppError.conflict('The agent did not respond');
    const { reason } = reply as { reason?: unknown };
    if (typeof reason === 'string') throw AppError.conflict(reason);
    return reply;
  }

  /**
   * From the agent; ignored unless that agent owns a capture of this kind with this id. A
   * screenshot sent with the element is stored and the IDE gets its id instead of the image.
   */
  async handleResult(
    kind: CaptureKind,
    agentId: number,
    payload: WebCaptureResultPayload | DesktopCaptureResultPayload | RegionCaptureResultPayload,
  ): Promise<void> {
    const capture = this.pending.get(payload.captureId);
    if (!capture || capture.agentId !== agentId || capture.kind !== kind) return;
    if (payload.status === 'recorded') {
      if (!capture.recording) {
        capture.finish({ status: 'failed', message: 'The browser sent a recording for an element capture' });
        return;
      }
      const steps = 'steps' in payload ? (payload.steps ?? []) : [];
      capture.finish({ status: 'recorded', steps: await this.storeStepScreenshots(steps, capture.userId) });
      return;
    }
    if (payload.status !== 'captured') {
      capture.finish({ status: payload.status, ...(payload.message ? { message: payload.message } : {}) });
      return;
    }
    if ('region' in payload) {
      if (!payload.region) {
        capture.finish({ status: 'failed', message: 'The agent reported a capture without an area' });
        return;
      }
      // A picture of the area (image --image) is stored; the IDE gets its id.
      const { picture, ...region } = payload.region;
      if (picture) {
        try {
          const stored = await this.saveScreenshot({ image: picture, width: region.width, height: region.height, highlight: { x: 0, y: 0, width: region.width, height: region.height } }, capture.userId);
          capture.finish({ status: 'captured', element: { ...region, imageId: stored.imageId } });
        } catch {
          capture.finish({ status: 'failed', message: 'The picture of the area could not be stored' });
        }
        return;
      }
      capture.finish({ status: 'captured', element: region });
      return;
    }
    // An auto web capture in the browser's own windows sends a desktop element instead.
    const browserUi = kind === 'web' && 'desktopElement' in payload && payload.desktopElement ? payload.desktopElement : null;
    const element = browserUi ?? ('element' in payload ? payload.element : null);
    if (!element) {
      capture.finish({ status: 'failed', message: 'The agent reported a capture without an element' });
      return;
    }
    const { screenshot, ...rest } = element;
    let stored: CaptureScreenshot | null = null;
    if (screenshot) {
      try {
        stored = await this.saveScreenshot(screenshot, capture.userId);
      } catch {
        // The element is what matters; the capture works without its picture.
        stored = null;
      }
    }
    capture.finish({
      status: 'captured',
      element: { ...rest, ...(stored ? { screenshot: stored } : {}), ...(browserUi ? { browserUi: true } : {}) } as CapturedElements[CaptureKind],
    });
  }

  /** The screenshots of recorded steps are stored like a capture's; a step whose picture fails keeps going without it. */
  private async storeStepScreenshots(steps: readonly AgentRecordedStep[], userId: number | null): Promise<RecordedWebStep[]> {
    const stored: RecordedWebStep[] = [];
    for (const { screenshot, ...step } of steps) {
      let picture: CaptureScreenshot | null = null;
      if (screenshot) {
        try {
          picture = await this.saveScreenshot(screenshot, userId);
        } catch {
          picture = null;
        }
      }
      stored.push(picture ? { ...step, screenshot: picture } : step);
    }
    return stored;
  }

  /** A stored capture screenshot (content type and bytes), or 404. */
  async getImage(id: string): Promise<{ contentType: string; data: Uint8Array }> {
    const image = await this.prisma.captureImage.findUnique({ where: { id }, select: { contentType: true, data: true } });
    if (!image) throw AppError.notFound('Screenshot not found');
    return image;
  }

  async getImageInfo(id: string): Promise<CaptureImageDto> {
    const image = await this.prisma.captureImage.findUnique({
      where: { id },
      select: { width: true, height: true, highlightX: true, highlightY: true, highlightWidth: true, highlightHeight: true, createdAt: true },
    });
    if (!image) throw AppError.notFound('Screenshot not found');
    return {
      imageId: id,
      width: image.width,
      height: image.height,
      highlight: { x: image.highlightX, y: image.highlightY, width: image.highlightWidth, height: image.highlightHeight },
      createdAt: image.createdAt.toISOString(),
    };
  }

  private async saveScreenshot(upload: CaptureScreenshotUpload, userId: number | null): Promise<CaptureScreenshot> {
    const match = /^data:(image\/(?:jpeg|png));base64,(.*)$/s.exec(upload.image);
    if (!match) throw new Error('Unsupported screenshot format');
    const data = Buffer.from(match[2]!, 'base64');
    const id = randomUUID();
    await this.prisma.captureImage.create({
      data: {
        id,
        contentType: match[1]!,
        data,
        width: upload.width,
        height: upload.height,
        highlightX: upload.highlight.x,
        highlightY: upload.highlight.y,
        highlightWidth: upload.highlight.width,
        highlightHeight: upload.highlight.height,
        createdById: userId,
      },
    });
    return { imageId: id, width: upload.width, height: upload.height, highlight: upload.highlight };
  }

  private async capture<K extends CaptureKind>(
    kind: K,
    user: AgentUser,
    agentId: number | undefined,
    aborted: AbortSignal,
    window: CaptureWindow | undefined,
    /** More for the agent's start event (web: the --browser page's address). */
    extra: Record<string, unknown> = {},
    options: { timeoutMs?: number; recording?: boolean } = {},
  ): Promise<CaptureOutcome<K>> {
    const agent = await this.pickAgent(user, agentId);
    const userId = user.id;
    const captureId = randomUUID();
    const events = EVENTS[kind];
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const recording = options.recording ?? false;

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
      const timer = setTimeout(() => cancelOnAgent(recording ? 'The recording ran out of time' : 'No element was picked in time'), timeoutMs);
      const onAbort = () => cancelOnAgent('Cancelled in the editor');
      aborted.addEventListener('abort', onAbort, { once: true });
      this.pending.set(captureId, { kind, agentId: agent, userId, recording, finish });
    });

    // The agent brings the window to the front first (older agents ignore it).
    const reply = await this.hub.requestFromAgent(agent, events.start, { captureId, ...(window ? { window } : {}), ...extra });
    const accepted = typeof reply === 'object' && reply !== null && (reply as { accepted?: unknown }).accepted === true;
    if (!accepted) {
      this.pending.get(captureId)?.finish({ status: 'failed' });
      const reason = typeof reply === 'object' && reply !== null ? (reply as { reason?: unknown }).reason : undefined;
      throw AppError.conflict(typeof reason === 'string' ? reason : 'The agent did not respond');
    }
    if (aborted.aborted) this.pending.get(captureId)?.finish({ status: 'cancelled' });
    return outcome;
  }

  /**
   * The agent to use: the given one (approved, online, and one this person may capture on: see
   * captureRefusal), else the only online one they may capture on.
   */
  async pickAgent(user: AgentUser, agentId: number | undefined): Promise<number> {
    if (agentId !== undefined) {
      const agent = await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } });
      if (!agent) throw AppError.notFound('Agent not found');
      const refusal = captureRefusal(agent, user);
      if (refusal) throw AppError.forbidden(refusal);
      if (agent.approvalStatus !== 'Approved') throw AppError.conflict(`Agent '${agent.name}' is not approved`);
      if (!this.hub.isAgentConnected(agentId)) throw AppError.conflict(`Agent '${agent.name}' is offline`);
      return agentId;
    }
    const connected = this.hub.connectedAgentIds();
    const online = (
      await this.prisma.agent.findMany({
        where: { id: { in: connected }, isActive: true, approvalStatus: 'Approved' },
        select: { id: true, name: true, unattended: true, ownerUserId: true, allowCapture: true },
      })
    ).filter((agent) => captureRefusal(agent, user) === null);
    if (online.length === 1) return online[0]!.id;
    if (connected.length === 0) throw AppError.conflict('No agent is online');
    throw AppError.conflict(online.length === 0 ? 'No agent you may capture on is online' : 'Several agents are online: choose the one on your computer');
  }
}
