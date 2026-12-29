import {
  checkTypedValue,
  type CreateGlobalValueRequest,
  type ExecutionGlobalValue,
  type GlobalValueDto,
  type GlobalValueType,
  type UpdateGlobalValueRequest,
} from '@botream/shared';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

const GLOBAL_INCLUDE = { updatedBy: { select: { username: true } } } satisfies Prisma.GlobalValueInclude;
type GlobalWithUpdater = Prisma.GlobalValueGetPayload<{ include: typeof GLOBAL_INCLUDE }>;

function toDto(global: GlobalWithUpdater): GlobalValueDto {
  return {
    id: global.id,
    name: global.name,
    type: global.type as GlobalValueType,
    value: global.value,
    description: global.description,
    updatedBy: global.updatedBy?.username ?? null,
    createdAt: global.createdAt.toISOString(),
    updatedAt: global.updatedAt.toISOString(),
  };
}

/**
 * Global values: what every task reads as `$Global.Name$`. Admins and Developers keep them; a run
 * gets the values of the moment it starts.
 */
export class GlobalValueService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<GlobalValueDto[]> {
    return (await this.prisma.globalValue.findMany({ include: GLOBAL_INCLUDE, orderBy: { name: 'asc' } })).map(toDto);
  }

  /** For `task:execute`: every global value as written, in name order. */
  async forExecution(): Promise<ExecutionGlobalValue[]> {
    const globals = await this.prisma.globalValue.findMany({ select: { name: true, type: true, value: true }, orderBy: { name: 'asc' } });
    return globals.map((global) => ({ name: global.name, type: global.type as GlobalValueType, value: global.value }));
  }

  async create(request: CreateGlobalValueRequest, actor: AuthUser, ipAddress: string): Promise<GlobalValueDto> {
    await this.ensureNameFree(request.name);
    const global = await this.prisma.globalValue.create({
      data: { name: request.name, type: request.type, value: request.value, description: request.description || null, updatedById: actor.id },
      include: GLOBAL_INCLUDE,
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.globalValueCreate, entityType: 'GlobalValue', entityId: global.id, details: { name: global.name, type: global.type }, ipAddress });
    return toDto(global);
  }

  async update(id: number, request: UpdateGlobalValueRequest, actor: AuthUser, ipAddress: string): Promise<GlobalValueDto> {
    const existing = await this.prisma.globalValue.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound('Global value not found');
    if (request.name !== undefined && request.name.toLowerCase() !== existing.name.toLowerCase()) await this.ensureNameFree(request.name);
    // A new value alone is checked against the type it keeps.
    if (request.value !== undefined && request.type === undefined) {
      const problem = checkTypedValue(existing.type, request.value);
      if (problem) throw AppError.badRequest(problem);
    }
    const global = await this.prisma.globalValue.update({
      where: { id },
      data: {
        ...(request.name !== undefined ? { name: request.name } : {}),
        ...(request.type !== undefined ? { type: request.type } : {}),
        ...(request.value !== undefined ? { value: request.value } : {}),
        ...(request.description !== undefined ? { description: request.description || null } : {}),
        updatedById: actor.id,
      },
      include: GLOBAL_INCLUDE,
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.globalValueUpdate,
      entityType: 'GlobalValue',
      entityId: id,
      details: {
        name: global.name,
        ...(global.name !== existing.name ? { previousName: existing.name } : {}),
        ...(global.type !== existing.type ? { type: global.type } : {}),
        ...(global.value !== existing.value ? { valueChanged: true } : {}),
      },
      ipAddress,
    });
    return toDto(global);
  }

  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const global = await this.prisma.globalValue.findUnique({ where: { id } });
    if (!global) throw AppError.notFound('Global value not found');
    await this.prisma.globalValue.delete({ where: { id } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.globalValueDelete, entityType: 'GlobalValue', entityId: id, details: { name: global.name }, ipAddress });
  }

  /** Names are compared as tasks use them: $Global.invoicefolder$ finds InvoiceFolder. */
  private async ensureNameFree(name: string): Promise<void> {
    const taken = await this.prisma.globalValue.findMany({ select: { name: true } });
    const clash = taken.find((global) => global.name.toLowerCase() === name.toLowerCase());
    if (clash) throw AppError.conflict(`A global value named '${clash.name}' already exists`);
  }
}
