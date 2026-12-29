import type { FastifyPluginAsync } from 'fastify';
import { directoryTestRequestSchema, testEmailRequestSchema, updateSettingsRequestSchema, type DirectoryTestResult, type RetentionResult, type SettingDto } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import { AUDIT_ACTIONS, type AuditService } from '../services/audit-service.js';
import type { DirectoryService } from '../services/directory-service.js';
import type { MailService } from '../services/mail-service.js';
import type { MaintenanceService } from '../services/maintenance-service.js';
import type { SettingsService } from '../services/settings-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface SettingsRoutesOptions {
  settingsService: SettingsService;
  mailService: MailService;
  maintenanceService: MaintenanceService;
  directoryService: DirectoryService;
  auditService: AuditService;
}

/** Global system settings. Admin only. */
export const settingsRoutes: FastifyPluginAsync<SettingsRoutesOptions> = async (app, { settingsService, mailService, maintenanceService, directoryService, auditService }) => {
  app.addHook('preHandler', app.requirePermission('settings.manage'));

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

  // Tries an account against the saved directory settings; nothing is created and the password is not kept.
  app.post('/settings/directory/test', async (request): Promise<DirectoryTestResult> => {
    const body = parseOrThrow(directoryTestRequestSchema, request.body);
    const actor = requireUser(request);
    const result = await directoryService.test(body.username, body.password);
    await auditService.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.directoryTest,
      entityType: 'SystemSetting',
      details: { username: body.username, ok: result.ok, roles: result.user?.roles ?? [] },
      ipAddress: request.ip,
    });
    return result;
  });

  app.post('/settings/retention/run', async (request): Promise<RetentionResult> =>
    maintenanceService.runRetentionNow(requireUser(request), request.ip),
  );
};
