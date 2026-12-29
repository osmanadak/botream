import type { FastifyPluginAsync } from 'fastify';
import {
  listFilesQuerySchema,
  listWindowsQuerySchema,
  pickPathRequestSchema,
  startWebCaptureRequestSchema,
  webExtractPreviewRequestSchema,
  type WebExtractPreview,
  type PickPathResult,
  type CaptureImageDto,
  type DirectoryListing,
  type OpenWindow,
  type WebRecordingResult,
} from '@botream/shared';
import { z } from 'zod';
import { requireUser } from '../plugins/auth.js';
import { agentUserOf } from '../services/agent-targets.js';
import type { CaptureService, DesktopCaptureOutcome, RegionCaptureOutcome, WebCaptureOutcome } from '../services/capture-service.js';
import { parseOrThrow } from '../utils/errors.js';

const captureImageParamsSchema = z.object({ id: z.string().uuid() });

export interface CaptureRoutesOptions {
  captureService: CaptureService;
}

/**
 * Element capture for the editor: the tasks.edit permission, and an agent the person may capture
 * on (their own workstation, or a robot that allows capture; agent managers any: captureRefusal).
 */
export const captureRoutes: FastifyPluginAsync<CaptureRoutesOptions> = async (app, { captureService }) => {
  app.addHook('preHandler', app.requirePermission('tasks.edit'));

  /**
   * Waits until the user picks an element in the browser (or cancels, or it times out). Closing
   * the request cancels the capture on the agent.
   */
  app.post('/captures/web', async (request, reply): Promise<WebCaptureOutcome> => {
    const body = parseOrThrow(startWebCaptureRequestSchema, request.body ?? {});
    const aborted = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted.abort();
    });
    const technology = body.technology === 'auto' || body.technology === 'html' || body.technology === 'uia' ? body.technology : undefined;
    return captureService.captureWebElement(agentUserOf(requireUser(request)), body.agentId, aborted.signal, body.window, body.browserUrl, technology);
  });

  /**
   * Records what the user does in Chrome until Stop (in the page banner or `/captures/record/finish`);
   * answers the steps, which the editor turns into commands. A long request (up to 30 minutes).
   */
  app.post('/captures/record/web', async (request, reply): Promise<WebRecordingResult> => {
    const body = parseOrThrow(startWebCaptureRequestSchema, request.body ?? {});
    const aborted = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted.abort();
    });
    return captureService.recordWeb(agentUserOf(requireUser(request)), body.agentId, aborted.signal, body.browserUrl);
  });

  /** Extract data wizard: how many items the selector finds in the open page, and the first rows. */
  app.post('/captures/web/preview', async (request): Promise<WebExtractPreview> => {
    return captureService.previewWebExtract(agentUserOf(requireUser(request)), parseOrThrow(webExtractPreviewRequestSchema, request.body ?? {}));
  });

  /** Stop clicked in the editor: the pending recording request answers with the steps so far. */
  app.post('/captures/record/finish', async (request): Promise<{ stopped: boolean }> => {
    const body = parseOrThrow(startWebCaptureRequestSchema, request.body ?? {});
    return { stopped: await captureService.finishRecording(agentUserOf(requireUser(request)), body.agentId) };
  });

  /** Windows open on the agent machine, to fill in a window variable. */
  app.get('/captures/windows', async (request): Promise<OpenWindow[]> => {
    return captureService.listWindows(agentUserOf(requireUser(request)), parseOrThrow(listWindowsQuerySchema, request.query).agentId);
  });

  /** A folder on the agent machine (or its drives), for the Browse button of file and folder params. */
  app.get('/captures/files', async (request): Promise<DirectoryListing> => {
    return captureService.listFiles(agentUserOf(requireUser(request)), parseOrThrow(listFilesQuerySchema, request.query));
  });

  /**
   * The Windows Open / Save / folder dialog on the agent's desktop, for the same Browse button
   * when the agent runs on the user's own computer. Waits for the user's answer.
   */
  app.post('/captures/path', async (request): Promise<PickPathResult> => {
    return captureService.pickPath(agentUserOf(requireUser(request)), parseOrThrow(pickPathRequestSchema, request.body ?? {}));
  });

  /** Same for desktop elements: the agent shows its picker over the user's desktop. */
  app.post('/captures/desktop', async (request, reply): Promise<DesktopCaptureOutcome> => {
    const body = parseOrThrow(startWebCaptureRequestSchema, request.body ?? {});
    const aborted = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted.abort();
    });
    const technology = body.technology === 'uia3' || body.technology === 'uia2' ? body.technology : 'auto';
    return captureService.captureDesktopElement(agentUserOf(requireUser(request)), body.agentId, aborted.signal, body.window, technology);
  });

  /** A screenshot taken at capture time (the element's position comes with the element). */
  app.get('/captures/images/:id', async (request, reply) => {
    const { id } = parseOrThrow(captureImageParamsSchema, request.params);
    const image = await captureService.getImage(id);
    // Never changes: a new capture gets a new id.
    return reply.header('cache-control', 'private, max-age=31536000, immutable').type(image.contentType).send(Buffer.from(image.data));
  });

  /** Size of a capture screenshot and where the element is in it. */
  app.get('/captures/images/:id/info', async (request): Promise<CaptureImageDto> => {
    const { id } = parseOrThrow(captureImageParamsSchema, request.params);
    return captureService.getImageInfo(id);
  });

  /** An area of the agent's screen (wait --type:screenchange): the user drags a rectangle. */
  app.post('/captures/region', async (request, reply): Promise<RegionCaptureOutcome> => {
    const body = parseOrThrow(startWebCaptureRequestSchema, request.body ?? {});
    const aborted = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted.abort();
    });
    return captureService.captureRegion(agentUserOf(requireUser(request)), body.agentId, aborted.signal, body.window, body.point ?? false, body.picture ?? false, body.sap ?? false);
  });
};
