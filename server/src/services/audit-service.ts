import type { AuditFacets, PaginatedAuditLogs, listAuditLogsQuerySchema } from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';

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
  taskPull: 'TASK_PULL',
  taskCancelPull: 'TASK_CANCEL_PULL',
  taskClone: 'TASK_CLONE',
  taskLockRelease: 'TASK_LOCK_RELEASE',
  taskExport: 'TASK_EXPORT',
  taskImport: 'TASK_IMPORT',
  /** The written parts of a task's documentation (technical description, developer notes) were saved. */
  taskDocumentationUpdate: 'TASK_DOCUMENTATION_UPDATE',
  executionStart: 'EXECUTION_START',
  executionCancel: 'EXECUTION_CANCEL',
  executionPause: 'EXECUTION_PAUSE',
  executionResume: 'EXECUTION_RESUME',
  /** stoptask/pausetask/resumetask --name: a run stopped, paused or resumed another task's runs. */
  executionTaskControl: 'EXECUTION_TASK_CONTROL',
  /** A run went past its task's maximum run time and the server stopped it. */
  executionTimeout: 'EXECUTION_TIMEOUT',
  agentConnectRejected: 'AGENT_CONNECT_REJECTED',
  directoryTest: 'DIRECTORY_TEST',
  triggerCreate: 'TRIGGER_CREATE',
  triggerUpdate: 'TRIGGER_UPDATE',
  triggerDelete: 'TRIGGER_DELETE',
  triggerTokenRenew: 'TRIGGER_TOKEN_RENEW',
  globalValueCreate: 'GLOBAL_VALUE_CREATE',
  globalValueUpdate: 'GLOBAL_VALUE_UPDATE',
  globalValueDelete: 'GLOBAL_VALUE_DELETE',
  vaultCreate: 'VAULT_CREATE',
  vaultUpdate: 'VAULT_UPDATE',
  vaultDelete: 'VAULT_DELETE',
  vaultPermissionsChange: 'VAULT_PERMISSIONS_CHANGE',
  credentialCreate: 'CREDENTIAL_CREATE',
  credentialUpdate: 'CREDENTIAL_UPDATE',
  credentialDelete: 'CREDENTIAL_DELETE',
  credentialAccess: 'CREDENTIAL_ACCESS',
  credentialAccessDenied: 'CREDENTIAL_ACCESS_DENIED',
  /** CyberArk did not return a credential's password (the reason, never a secret). */
  credentialAccessFailed: 'CREDENTIAL_ACCESS_FAILED',
  /** A CyberArk vault's connection or a CyberArk credential's lookup was tried from the vault forms. */
  vaultConnectionTest: 'VAULT_CONNECTION_TEST',
  credentialTest: 'CREDENTIAL_TEST',
  scheduleCreate: 'SCHEDULE_CREATE',
  scheduleUpdate: 'SCHEDULE_UPDATE',
  scheduleDelete: 'SCHEDULE_DELETE',
  scheduleRunNow: 'SCHEDULE_RUN_NOW',
  settingsUpdate: 'SETTINGS_UPDATE',
  aiGenerateTask: 'AI_GENERATE_TASK',
  aiAnalyzeFailure: 'AI_ANALYZE_FAILURE',
  aiTaskCommand: 'AI_TASK_COMMAND',
  aiRefineRecording: 'AI_REFINE_RECORDING',
  aiExplore: 'AI_EXPLORE',
  /** Improve with AI in a task's documentation window (the texts are not saved by it). */
  aiImproveDocumentation: 'AI_IMPROVE_DOCUMENTATION',
  healingApply: 'HEALING_APPLY',
  healingDismiss: 'HEALING_DISMISS',
  agentTokenView: 'AGENT_TOKEN_VIEW',
  mailTest: 'MAIL_TEST',
  retentionRun: 'RETENTION_RUN',
  roleCreate: 'ROLE_CREATE',
  roleUpdate: 'ROLE_UPDATE',
  roleDelete: 'ROLE_DELETE',
  agentApprove: 'AGENT_APPROVE',
  agentReject: 'AGENT_REJECT',
  agentActivate: 'AGENT_ACTIVATE',
  agentDeactivate: 'AGENT_DEACTIVATE',
  /** An administrator woke an agent machine (Wake-on-LAN). */
  agentWake: 'AGENT_WAKE',
  /** An agent manager set who may use an agent by hand (its owner, capture on a robot). */
  agentAccessUpdate: 'AGENT_ACCESS_UPDATE',
  /** An agent was issued its own secret on its first connection (trust on first use). */
  agentIdentityIssued: 'AGENT_IDENTITY_ISSUED',
  /** An agent manager cleared an agent's secret (the next connection gets a new one). */
  agentIdentityReset: 'AGENT_IDENTITY_RESET',
  /** Someone completed a human task in the Inbox. */
  humanTaskComplete: 'HUMAN_TASK_COMPLETE',
  agentGroupCreate: 'AGENT_GROUP_CREATE',
  agentGroupUpdate: 'AGENT_GROUP_UPDATE',
  agentGroupDelete: 'AGENT_GROUP_DELETE',
  agentInstallerUpload: 'AGENT_INSTALLER_UPLOAD',
  businessUnitCreate: 'BUSINESS_UNIT_CREATE',
  businessUnitUpdate: 'BUSINESS_UNIT_UPDATE',
  businessUnitDelete: 'BUSINESS_UNIT_DELETE',
  queueCreate: 'QUEUE_CREATE',
  queueUpdate: 'QUEUE_UPDATE',
  queueDelete: 'QUEUE_DELETE',
  /** An administrator installed a license file (Administration → Licenses). */
  licenseUpload: 'LICENSE_UPLOAD',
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

function parseDetails(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };
  } catch {
    return { text: json };
  }
}

export class AuditService {
  constructor(private readonly prisma: PrismaClient) {}

  /** Newest first, filtered. */
  async list(query: z.output<typeof listAuditLogsQuerySchema>): Promise<PaginatedAuditLogs> {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.from || query.to
        ? { timestamp: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } }
        : {}),
      ...(query.search ? { OR: [{ entityId: query.search }, { details: { contains: query.search } }, { ipAddress: query.search }] } : {}),
    };
    const [total, entries] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        include: { user: { select: { username: true } } },
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: entries.map((entry) => ({
        id: entry.id.toString(),
        timestamp: entry.timestamp.toISOString(),
        userId: entry.userId,
        username: entry.user?.username ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        details: parseDetails(entry.details),
        ipAddress: entry.ipAddress,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The actions and entity types that occur, for the filters. */
  async facets(): Promise<AuditFacets> {
    const [actions, entityTypes] = await Promise.all([
      this.prisma.auditLog.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } }),
      this.prisma.auditLog.findMany({ distinct: ['entityType'], select: { entityType: true }, orderBy: { entityType: 'asc' } }),
    ]);
    return { actions: actions.map((row) => row.action), entityTypes: entityTypes.map((row) => row.entityType) };
  }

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
