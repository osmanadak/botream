import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  agentInstallationCheckRequestSchema,
  saveAgentGroupRequestSchema,
  updateAgentRequestSchema,
  type AdminAgentDto,
  type AgentGroupDto,
  type AgentInstallationCheckResponse,
  type AgentInstallerInfoDto,
  type AgentRegistrationTokenDto,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import { AUDIT_ACTIONS, type AuditService } from '../services/audit-service.js';
import type { AgentGroupService } from '../services/agent-group-service.js';
import type { AgentService } from '../services/agent-service.js';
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
}

const INSTALLATION_CHECKS_PER_MINUTE = 20;
const AGENT_INSTALLER = /^Task1-Agent-(\d+)\.(\d+)\.(\d+)\.msi$/i;

/** The newest Task1-Agent-x.y.z.msi in the downloads folder. */
export async function findAgentInstaller(downloadsDir: string | null): Promise<AgentInstallerInfoDto['installer']> {
  if (!downloadsDir) return null;
  let names: string[];
  try {
    names = await readdir(downloadsDir);
  } catch {
    return null;
  }
  const version = (name: string) => (AGENT_INSTALLER.exec(name) ?? []).slice(1).map(Number);
  const newest = names
    .filter((name) => AGENT_INSTALLER.test(name))
    .sort((a, b) => {
      const [x, y] = [version(a), version(b)];
      return (y[0]! - x[0]!) || (y[1]! - x[1]!) || (y[2]! - x[2]!);
    })[0];
  if (!newest) return null;
  const { size } = await stat(join(downloadsDir, newest));
  return { fileName: newest, url: `/downloads/${encodeURIComponent(newest)}`, sizeBytes: size };
}

/**
 * Agent administration (approval, deactivation) and agent groups. Groups can be read by the
 * roles that create schedules; everything else is Admin only.
 */
export const agentRoutes: FastifyPluginAsync<AgentRoutesOptions> = async (app, { agentService, agentGroupService, auditService, agentRegistrationToken, downloadsDir }) => {
  const adminOnly = { preHandler: app.requireRole('Admin') };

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

  app.put('/admin/agents/:id', adminOnly, async (request): Promise<AdminAgentDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateAgentRequestSchema, request.body);
    return agentService.update(id, body, requireUser(request), request.ip);
  });

  app.get('/agent-groups', { preHandler: app.requireRole('Admin', 'Developer', 'Runner') }, async (): Promise<AgentGroupDto[]> => agentGroupService.list());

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
