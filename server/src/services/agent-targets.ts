import type { PrismaClient } from '../generated/prisma/client.js';
import { RUNNER_AGENT_WHERE } from '../licensing/license-service.js';
import { AppError } from '../utils/errors.js';

/**
 * Schedules and triggers run with nobody present, so they need unattended robot agents (Runner
 * license seats): a workstation agent is refused as their target, and so is a group whose members
 * are all workstations. A group with robots may also hold workstations; runs then go to the robots.
 */
export async function assertRobotTarget(prisma: PrismaClient, agentId: number | null, agentGroupId: number | null, what: 'Schedules' | 'Triggers'): Promise<void> {
  if (agentId !== null) {
    const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { name: true, unattended: true } });
    if (agent?.unattended === false) {
      throw AppError.badRequest(`'${agent.name}' is a workstation agent. ${what} run on unattended robot agents (Runner license): choose a robot agent`);
    }
  }
  if (agentGroupId !== null) {
    const [members, robots] = await Promise.all([
      prisma.agentGroupMember.count({ where: { agentGroupId } }),
      prisma.agentGroupMember.count({ where: { agentGroupId, agent: RUNNER_AGENT_WHERE } }),
    ]);
    if (members > 0 && robots === 0) {
      throw AppError.badRequest(`Every agent of this group is a workstation agent. ${what} run on unattended robot agents (Runner license): add a robot agent to the group or choose another`);
    }
  }
}
