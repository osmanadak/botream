import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  saveAgentGroupRequestSchema,
  updateAgentRequestSchema,
  type AdminAgentDto,
  type AgentGroupDto,
  type AgentRegistrationTokenDto,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import { AUDIT_ACTIONS, type AuditService } from '../services/audit-service.js';
import type { AgentGroupService } from '../services/agent-group-service.js';
import type { AgentService } from '../services/agent-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface AgentRoutesOptions {
  agentService: AgentService;
  agentGroupService: AgentGroupService;
  auditService: AuditService;
  /** The shared secret agents connect with (null: agent connections are refused). */
  agentRegistrationToken: string | null;
}

/**
 * Agent administration (approval, deactivation) and agent groups. Groups can be read by the
 * roles that create schedules; everything else is Admin only.
 */
export const agentRoutes: FastifyPluginAsync<AgentRoutesOptions> = async (app, { agentService, agentGroupService, auditService, agentRegistrationToken }) => {
  const adminOnly = { preHandler: app.requireRole('Admin') };

  app.get('/admin/agents', adminOnly, async (): Promise<AdminAgentDto[]> => agentService.adminList());

  /** What an agent installation needs; every look at the secret is audited. */
  app.get('/admin/agents/registration-token', adminOnly, async (request): Promise<AgentRegistrationTokenDto> => {
    await auditService.record({ userId: requireUser(request).id, action: AUDIT_ACTIONS.agentTokenView, entityType: 'Agent', ipAddress: request.ip });
    return { token: agentRegistrationToken };
  });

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
