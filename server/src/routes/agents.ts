import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  ADMIN_ROLE_NAME,
  agentInstallationCheckRequestSchema,
  saveAgentGroupRequestSchema,
  updateAgentAccessSchema,
  updateAgentRequestSchema,
  type AdminAgentDto,
  type AgentDto,
  type AgentGroupDto,
  type AgentInstallationCheckResponse,
  type AgentInstallerInfoDto,
  type AgentRegistrationTokenDto,
  type AgentUpdateInfoDto,
} from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import { isAdmin } from '../services/access-service.js';
import { AUDIT_ACTIONS, type AuditService } from '../services/audit-service.js';
import type { AgentGroupService } from '../services/agent-group-service.js';
import type { AgentService, AgentWakeResult } from '../services/agent-service.js';
import { AgentInstallerHashes, checkInstallerUpload, findAgentInstaller, readInstallerSignature, saveAgentInstaller } from '../services/agent-installer.js';
import { UPDATE_SIGNING_PUBLIC_KEY, verifyUpdateSignature } from '../services/agent-update-signature.js';
import type { SettingsService } from '../services/settings-service.js';
import { secretsMatch } from '../utils/crypto.js';
import { AppError, parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface AgentRoutesOptions {
  agentService: AgentService;
  agentGroupService: AgentGroupService;
  auditService: AuditService;
  /** The shared secret agents connect with (null: agent connections are refused). */
  agentRegistrationToken: string | null;
  /** `<web root>/downloads`, where the server installer puts the agent MSI (null: no web app served). */
  downloadsDir: string | null;
  settingsService: SettingsService;
  /** Tests only: the key agent installers must be signed with (default: the build's, UPDATE_SIGNING_PUBLIC_KEY). */
  updateSigningPublicKey?: string;
}

const INSTALLATION_CHECKS_PER_MINUTE = 20;
const UPDATE_CHECKS_PER_MINUTE = 60;
/** An agent MSI with Playwright's browsers is a few hundred MB at most. */
const INSTALLER_UPLOAD_LIMIT = 600 * 1024 * 1024;
const installerUploadQuerySchema = z.object({ fileName: z.string().min(1).max(100) });

/**
 * Agent administration (approval, deactivation) and agent groups. Groups can be read by users
 * who run tasks or set up schedules and triggers; everything else needs agents.manage.
 */
export const agentRoutes: FastifyPluginAsync<AgentRoutesOptions> = async (
  app,
  { agentService, agentGroupService, auditService, agentRegistrationToken, downloadsDir, settingsService, updateSigningPublicKey = UPDATE_SIGNING_PUBLIC_KEY },
) => {
  const adminOnly = { preHandler: app.requirePermission('agents.manage') };

  /** Active agents with their live status: for running, capturing and choosing where schedules and triggers run. */
  app.get('/agents', { preHandler: app.requirePermission('tasks.run', 'executions.viewAll', 'tasks.edit', 'schedules.manage', 'triggers.manage', 'agents.manage') }, async (): Promise<AgentDto[]> => agentService.list());

  app.get('/admin/agents', adminOnly, async (): Promise<AdminAgentDto[]> => agentService.adminList());

  /** What an agent installation needs; every look at the secret is audited. */
  app.get('/admin/agents/registration-token', adminOnly, async (request): Promise<AgentRegistrationTokenDto> => {
    await auditService.record({ userId: requireUser(request).id, action: AUDIT_ACTIONS.agentTokenView, entityType: 'Agent', ipAddress: request.ip });
    return { token: agentRegistrationToken };
  });

  /**
   * The agent installer's connection test. Public because the installer has no user; the
   * registration token is what it proves. Failed attempts are audited like refused agents.
   */
  app.post(
    '/agents/installation-check',
    { config: { public: true, rateLimit: { max: INSTALLATION_CHECKS_PER_MINUTE, timeWindow: '1 minute' } } },
    async (request): Promise<AgentInstallationCheckResponse> => {
      const body = parseOrThrow(agentInstallationCheckRequestSchema, request.body);
      if (!agentRegistrationToken) throw AppError.forbidden('Agent connections are disabled on this server (no registration token is set)');
      if (!secretsMatch(agentRegistrationToken, body.token)) {
        await auditService.record({
          userId: null,
          action: AUDIT_ACTIONS.agentConnectRejected,
          entityType: 'Agent',
          details: { reason: 'invalid token (installer check)', name: body.name },
          ipAddress: request.ip,
        });
        throw AppError.unauthorized('The registration token is not correct');
      }
      return agentService.installationCheck(body.name, body.machineKey);
    },
  );

  /** The agent MSI in the web app's downloads folder (put there by the server installer). */
  app.get('/admin/agents/installer', adminOnly, async (): Promise<AgentInstallerInfoDto> => ({ installer: await findAgentInstaller(downloadsDir) }));

  /**
   * A newer agent installer, uploaded by an administrator (the body is the MSI itself, its `.sig`
   * in the X-Botream-Signature header). Agents with auto-update on install it when idle; the
   * Install agent dialog offers it from then on. Members of the Admin role only, and only packages
   * signed on the build machine: agents install it as Local System on every machine.
   */
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: INSTALLER_UPLOAD_LIMIT }, (_request, body, done) => done(null, body));
  app.put('/admin/agents/installer', { ...adminOnly, bodyLimit: INSTALLER_UPLOAD_LIMIT }, async (request): Promise<AgentInstallerInfoDto> => {
    if (!isAdmin(requireUser(request))) throw AppError.forbidden(`Only members of the ${ADMIN_ROLE_NAME} role can upload agent installers`);
    if (!downloadsDir) throw AppError.conflict('This server serves no web app, so it cannot offer installers');
    const { fileName } = parseOrThrow(installerUploadQuerySchema, request.query);
    if (!Buffer.isBuffer(request.body)) throw AppError.badRequest('Send the MSI as the request body (application/octet-stream)');
    const signature = request.headers['x-botream-signature'];
    const signatureText = typeof signature === 'string' ? signature : undefined;
    const problem = checkInstallerUpload(fileName, request.body, signatureText, updateSigningPublicKey);
    if (problem) throw AppError.badRequest(problem);
    const installer = await saveAgentInstaller(downloadsDir, fileName, request.body, signatureText!, updateSigningPublicKey);
    await auditService.record({
      userId: requireUser(request).id,
      action: AUDIT_ACTIONS.agentInstallerUpload,
      entityType: 'Agent',
      details: { fileName: installer.fileName, version: installer.version, sizeBytes: installer.sizeBytes },
      ipAddress: request.ip,
    });
    return { installer: await findAgentInstaller(downloadsDir) };
  });

  /**
   * Polled by the BotreamAgent service of installed agents (no user, like the download itself).
   * Only a package whose signature checks out is offered: agents from 0.1.10 check it again,
   * older ones rely on this.
   */
  const hashes = downloadsDir ? new AgentInstallerHashes(downloadsDir) : null;
  let unsignedWarned: string | null = null;
  app.get(
    '/agents/update',
    { config: { public: true, rateLimit: { max: UPDATE_CHECKS_PER_MINUTE, timeWindow: '1 minute' } } },
    async (): Promise<AgentUpdateInfoDto> => {
      const autoUpdate = Boolean(await settingsService.get('agents.autoUpdate'));
      const installer = await findAgentInstaller(downloadsDir);
      if (!installer || !hashes || !downloadsDir) return { autoUpdate, installer: null };
      const sha256 = await hashes.sha256(installer);
      const signature = await readInstallerSignature(downloadsDir, installer.fileName);
      if (!verifyUpdateSignature(signature, { ...installer, sha256 }, updateSigningPublicKey)) {
        if (unsignedWarned !== installer.fileName) app.log.warn({ fileName: installer.fileName }, 'The agent installer has no valid signature (.sig): agents are not offered it');
        unsignedWarned = installer.fileName;
        return { autoUpdate, installer: null };
      }
      return { autoUpdate, installer: { ...installer, sha256, signature: signature! } };
    },
  );

  app.put('/admin/agents/:id', adminOnly, async (request): Promise<AdminAgentDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateAgentRequestSchema, request.body);
    return agentService.update(id, body, requireUser(request), request.ip);
  });

  /** Wake-on-LAN for an offline agent's machine. */
  app.post('/admin/agents/:id/wake', adminOnly, async (request): Promise<AgentWakeResult> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return agentService.wake(id, requireUser(request), request.ip);
  });

  /** People who can own a workstation agent (agent managers may not see the user administration). */
  app.get('/admin/agents/owners', adminOnly, async () => agentService.ownerCandidates());

  /** Who may use the agent by hand: a workstation's owner, capture on a robot. */
  app.put('/admin/agents/:id/access', adminOnly, async (request): Promise<AdminAgentDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateAgentAccessSchema, request.body);
    return agentService.updateAccess(id, body, requireUser(request), request.ip);
  });

  /** Clears the agent's own secret (e.g. after a reinstall): its next connection gets a new one. */
  app.post('/admin/agents/:id/reset-identity', adminOnly, async (request): Promise<AdminAgentDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return agentService.resetIdentity(id, requireUser(request), request.ip);
  });

  app.get('/agent-groups', { preHandler: app.requirePermission('tasks.run', 'agents.manage', 'schedules.manage', 'triggers.manage') }, async (): Promise<AgentGroupDto[]> => agentGroupService.list());

  app.post('/agent-groups', adminOnly, async (request, reply): Promise<AgentGroupDto> => {
    const body = parseOrThrow(saveAgentGroupRequestSchema, request.body);
    const group = await agentGroupService.create(body, requireUser(request), request.ip);
    reply.status(201);
    return group;
  });

  app.put('/agent-groups/:id', adminOnly, async (request): Promise<AgentGroupDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(saveAgentGroupRequestSchema, request.body);
    return agentGroupService.update(id, body, requireUser(request), request.ip);
  });

  app.delete('/agent-groups/:id', adminOnly, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await agentGroupService.delete(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });
};
