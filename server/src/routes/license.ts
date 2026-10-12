import type { FastifyPluginAsync } from 'fastify';
import { uploadLicenseRequestSchema, type LicenseCheckResult, type LicenseInfoDto, type LicenseStatusDto, type LicenseUploadResult } from '@task1/shared';
import type { LicenseService } from '../licensing/license-service.js';
import { requireUser } from '../plugins/auth.js';
import { parseOrThrow } from '../utils/errors.js';

export interface LicenseRoutesOptions {
  licenseService: LicenseService;
}

/**
 * The license. `GET /license/status` is for everyone signed in (banners); the rest is for members
 * of the Admin role only (not a permission: a role cannot be given access to the license).
 */
export const licenseRoutes: FastifyPluginAsync<LicenseRoutesOptions> = async (app, { licenseService }) => {
  app.get('/license/status', async (request): Promise<LicenseStatusDto> => {
    requireUser(request);
    return licenseService.status();
  });

  app.get('/license', async (request): Promise<LicenseInfoDto> => {
    licenseService.assertAdmin(requireUser(request));
    return licenseService.info();
  });

  // What a file holds, verified, before it is installed (the confirmation on the Licenses page).
  app.post('/license/check', async (request): Promise<LicenseCheckResult> => {
    licenseService.assertAdmin(requireUser(request));
    const body = parseOrThrow(uploadLicenseRequestSchema, request.body);
    return licenseService.check(body.content);
  });

  // The body is JSON with the text of the .lic file: { "content": "…" }.
  app.post('/license', async (request, reply): Promise<LicenseUploadResult> => {
    const user = requireUser(request);
    licenseService.assertAdmin(user);
    const body = parseOrThrow(uploadLicenseRequestSchema, request.body);
    const result = await licenseService.upload(body.content, user, request.ip);
    reply.status(201);
    return result;
  });
};
