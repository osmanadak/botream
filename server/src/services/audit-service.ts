import type { PrismaClient } from '../generated/prisma/client.js';

export const AUDIT_ACTIONS = {
  loginSuccess: 'LOGIN_SUCCESS',
  loginFailed: 'LOGIN_FAILED',
  logout: 'LOGOUT',
  refreshTokenReuse: 'REFRESH_TOKEN_REUSE_DETECTED',
  userCreate: 'USER_CREATE',
  userUpdate: 'USER_UPDATE',
  userDeactivate: 'USER_DEACTIVATE',
  taskCreate: 'TASK_CREATE',
  taskUpdate: 'TASK_UPDATE',
  taskDelete: 'TASK_DELETE',
  taskVersionCreate: 'TASK_VERSION_CREATE',
  executionStart: 'EXECUTION_START',
  executionCancel: 'EXECUTION_CANCEL',
  agentConnectRejected: 'AGENT_CONNECT_REJECTED',
  vaultCreate: 'VAULT_CREATE',
  vaultUpdate: 'VAULT_UPDATE',
  vaultDelete: 'VAULT_DELETE',
  vaultPermissionsChange: 'VAULT_PERMISSIONS_CHANGE',
  credentialCreate: 'CREDENTIAL_CREATE',
  credentialUpdate: 'CREDENTIAL_UPDATE',
  credentialDelete: 'CREDENTIAL_DELETE',
  credentialAccess: 'CREDENTIAL_ACCESS',
  credentialAccessDenied: 'CREDENTIAL_ACCESS_DENIED',
  scheduleCreate: 'SCHEDULE_CREATE',
  scheduleUpdate: 'SCHEDULE_UPDATE',
  scheduleDelete: 'SCHEDULE_DELETE',
  scheduleRunNow: 'SCHEDULE_RUN_NOW',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export interface AuditEntry {
  userId: number | null;
  action: AuditAction;
  entityType: string;
  entityId?: string | number | null;
  /** Must never contain secrets (passwords, tokens). */
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export class AuditService {
  constructor(private readonly prisma: PrismaClient) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        userId: entry.userId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId == null ? null : String(entry.entityId),
        details: entry.details ? JSON.stringify(entry.details) : null,
        ipAddress: entry.ipAddress ?? null,
      },
    });
  }
}
