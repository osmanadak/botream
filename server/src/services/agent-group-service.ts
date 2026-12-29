import type { AgentGroupDto, saveAgentGroupRequestSchema } from '@botream/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

type SaveInput = z.output<typeof saveAgentGroupRequestSchema>;

const GROUP_INCLUDE = {
  members: { include: { agent: { select: { id: true, name: true } } } },
  createdBy: { select: { username: true } },
  _count: { select: { schedules: true } },
} satisfies Prisma.AgentGroupInclude;

type GroupWithRelations = Prisma.AgentGroupGetPayload<{ include: typeof GROUP_INCLUDE }>;

function toDto(group: GroupWithRelations): AgentGroupDto {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    agents: group.members.map((member) => member.agent).sort((a, b) => a.name.localeCompare(b.name)),
    scheduleCount: group._count.schedules,
    createdBy: group.createdBy.username,
    createdAt: group.createdAt.toISOString(),
  };
}

/** Named sets of agents; a schedule that targets a group runs on its first free member. */
export class AgentGroupService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AgentGroupDto[]> {
    const groups = await this.prisma.agentGroup.findMany({ include: GROUP_INCLUDE, orderBy: { name: 'asc' } });
    return groups.map(toDto);
  }

  async create(input: SaveInput, actor: AuthUser, ipAddress: string): Promise<AgentGroupDto> {
    await this.assertUniqueName(input.name, null);
    const agentIds = await this.existingAgents(input.agentIds);
    const group = await this.prisma.agentGroup.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        createdById: actor.id,
        members: { create: agentIds.map((agentId) => ({ agentId })) },
      },
      include: GROUP_INCLUDE,
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.agentGroupCreate, entityType: 'AgentGroup', entityId: group.id, details: { name: group.name, agentIds }, ipAddress });
    return toDto(group);
  }

  async update(id: number, input: SaveInput, actor: AuthUser, ipAddress: string): Promise<AgentGroupDto> {
    await this.getOrThrow(id);
    await this.assertUniqueName(input.name, id);
    const agentIds = await this.existingAgents(input.agentIds);
    const [, , group] = await this.prisma.$transaction([
      this.prisma.agentGroupMember.deleteMany({ where: { agentGroupId: id } }),
      this.prisma.agentGroupMember.createMany({ data: agentIds.map((agentId) => ({ agentGroupId: id, agentId })) }),
      this.prisma.agentGroup.update({ where: { id }, data: { name: input.name, description: input.description ?? null }, include: GROUP_INCLUDE }),
    ]);
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.agentGroupUpdate, entityType: 'AgentGroup', entityId: id, details: { name: group.name, agentIds }, ipAddress });
    return toDto(group);
  }

  /** A group that schedules still target cannot be deleted. */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const group = await this.getOrThrow(id);
    if (group._count.schedules > 0) {
      throw AppError.conflict(`${group._count.schedules} schedule(s) run on this group: point them elsewhere first`);
    }
    await this.prisma.agentGroup.delete({ where: { id } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.agentGroupDelete, entityType: 'AgentGroup', entityId: id, details: { name: group.name }, ipAddress });
  }

  private async getOrThrow(id: number): Promise<GroupWithRelations> {
    const group = await this.prisma.agentGroup.findUnique({ where: { id }, include: GROUP_INCLUDE });
    if (!group) throw AppError.notFound('Agent group not found');
    return group;
  }

  private async assertUniqueName(name: string, exceptId: number | null): Promise<void> {
    const owner = await this.prisma.agentGroup.findUnique({ where: { name } });
    if (owner && owner.id !== exceptId) throw AppError.conflict(`An agent group named '${name}' already exists`);
  }

  private async existingAgents(agentIds: readonly number[]): Promise<number[]> {
    const unique = [...new Set(agentIds)];
    const found = await this.prisma.agent.findMany({ where: { id: { in: unique } }, select: { id: true } });
    if (found.length !== unique.length) throw AppError.badRequest('One or more agents do not exist');
    return unique;
  }
}
