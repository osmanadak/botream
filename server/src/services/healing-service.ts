import type { AgentHealingPayload, HealingKind, HealingSuggestion } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

/**
 * Self-healing records: elements a run did not find by their selector and replaced with the most
 * similar one. The editor shows the latest healing of a command as a suggested new locator.
 */
export class HealingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** From the agent running the execution; others' reports are ignored. */
  async record(agentId: number, payload: AgentHealingPayload): Promise<void> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId }, select: { id: true } });
    if (!execution || payload.entries.length === 0) return;
    await this.prisma.healingEvent.createMany({
      data: payload.entries.map((entry) => ({
        executionId: execution.id,
        commandId: entry.commandId,
        line: entry.line ?? null,
        kind: entry.kind,
        original: entry.original,
        healed: entry.healed,
        score: entry.score,
        properties: JSON.stringify(entry.properties),
        used: entry.used ?? true,
      })),
    });
  }

  /** The latest healing of each of these commands, with the number of runs that healed it. */
  async lookup(commandIds: readonly string[]): Promise<HealingSuggestion[]> {
    if (commandIds.length === 0) return [];
    const events = await this.prisma.healingEvent.findMany({
      where: { commandId: { in: [...new Set(commandIds)] } },
      orderBy: { createdAt: 'desc' },
      select: { commandId: true, executionId: true, kind: true, original: true, healed: true, score: true, properties: true, used: true, createdAt: true },
    });
    const byCommand = new Map<string, { latest: (typeof events)[number]; runs: Set<bigint> }>();
    for (const event of events) {
      const entry = byCommand.get(event.commandId);
      if (entry) entry.runs.add(event.executionId);
      else byCommand.set(event.commandId, { latest: event, runs: new Set([event.executionId]) });
    }
    return [...byCommand.values()].map(({ latest, runs }) => ({
      commandId: latest.commandId,
      kind: latest.kind as HealingKind,
      count: runs.size,
      lastAt: latest.createdAt.toISOString(),
      score: latest.score,
      original: latest.original,
      healed: latest.healed,
      properties: parseProperties(latest.properties),
      used: latest.used,
    }));
  }

  /** The command was fixed (the suggestion applied) or the suggestion is not wanted: its healings are forgotten. */
  async dismiss(commandId: string, actor: AuthUser, ipAddress: string, applied: boolean): Promise<number> {
    const { count } = await this.prisma.healingEvent.deleteMany({ where: { commandId } });
    if (count > 0) {
      await this.audit.record({
        userId: actor.id,
        action: applied ? AUDIT_ACTIONS.healingApply : AUDIT_ACTIONS.healingDismiss,
        entityType: 'Command',
        entityId: commandId,
        details: { healings: count },
        ipAddress,
      });
    }
    return count;
  }
}

function parseProperties(json: string): Record<string, string> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}
