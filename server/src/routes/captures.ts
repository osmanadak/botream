import type { FastifyPluginAsync } from 'fastify';
import {
  listFilesQuerySchema,
  listWindowsQuerySchema,
  startWebCaptureRequestSchema,
  type DirectoryListing,
  type OpenWindow,
} from '@task1/shared';
import type { CaptureService, DesktopCaptureOutcome, WebCaptureOutcome } from '../services/capture-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface CaptureRoutesOptions {
  captureService: CaptureService;
}

/** Element capture for the editor: Admin and Developer. */
export const captureRoutes: FastifyPluginAsync<CaptureRoutesOptions> = async (app, { captureService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer'));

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
    return captureService.captureWebElement(body.agentId, aborted.signal, body.window);
  });

  /** Windows open on the agent machine, to fill in a window variable. */
  app.get('/captures/windows', async (request): Promise<OpenWindow[]> => {
    return captureService.listWindows(parseOrThrow(listWindowsQuerySchema, request.query).agentId);
  });

  /** A folder on the agent machine (or its drives), for the Browse button of file and folder params. */
  app.get('/captures/files', async (request): Promise<DirectoryListing> => {
    return captureService.listFiles(parseOrThrow(listFilesQuerySchema, request.query));
  });

  /** Same for desktop elements: the agent shows its picker over the user's desktop. */
  app.post('/captures/desktop', async (request, reply): Promise<DesktopCaptureOutcome> => {
    const body = parseOrThrow(startWebCaptureRequestSchema, request.body ?? {});
    const aborted = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) aborted.abort();
    });
    return captureService.captureDesktopElement(body.agentId, aborted.signal, body.window);
  });
};
