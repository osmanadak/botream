import type { FastifyPluginAsync } from 'fastify';
import { testEmailRequestSchema, updateSettingsRequestSchema, type RetentionResult, type SettingDto } from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { MailService } from '../services/mail-service.js';
import type { MaintenanceService } from '../services/maintenance-service.js';
import type { SettingsService } from '../services/settings-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface SettingsRoutesOptions {
  settingsService: SettingsService;
  mailService: MailService;
  maintenanceService: MaintenanceService;
}

/** Global system settings. Admin only. */
export const settingsRoutes: FastifyPluginAsync<SettingsRoutesOptions> = async (app, { settingsService, mailService, maintenanceService }) => {
  app.addHook('preHandler', app.requireRole('Admin'));

  app.get('/settings', async (): Promise<SettingDto[]> => settingsService.list());

  app.put('/settings', async (request): Promise<SettingDto[]> => {
    const body = parseOrThrow(updateSettingsRequestSchema, request.body);
    return settingsService.update(body.values, requireUser(request), request.ip);
  });

  app.post('/settings/mail/test', async (request, reply) => {
    const body = parseOrThrow(testEmailRequestSchema, request.body);
    await mailService.sendTest(body.to, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.post('/settings/retention/run', async (request): Promise<RetentionResult> =>
    maintenanceService.runRetentionNow(requireUser(request), request.ip),
  );
};
