import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { AuthUser } from '../utils/jwt.js';
import { can } from './access-service.js';
import { AppError } from '../utils/errors.js';

/** Unattended robots, and agents too old to say how they were installed (treated as robots). */
export const ROBOT_AGENT_WHERE: Prisma.AgentWhereInput = { OR: [{ unattended: true }, { unattended: null }] };

/** Someone using an agent by hand (a run from the Run dialog or the editor, a capture). */
export interface AgentUser {
  id: number;
  /** tasks.edit: only Bot Creators try tasks out on workstation agents. */
  editsTasks: boolean;
  /** agents.manage: may use every agent. */
  managesAgents: boolean;
}

export function agentUserOf(user: AuthUser): AgentUser {
  return { id: user.id, editsTasks: can(user, 'tasks.edit'), managesAgents: can(user, 'agents.manage') };
}

type AgentAccessFields = { name: string; unattended: boolean | null; ownerUserId: number | null; allowCapture?: boolean };

/**
 * A workstation agent is a person's own machine: tasks run there as that person, on their desktop
 * and in their browser. So only its owner (a Bot Creator) and agent managers use it by hand; a
 * workstation without an owner only agent managers. Null when the person may run tasks on it.
 */
export function workstationRunRefusal(agent: AgentAccessFields, person: AgentUser): string | null {
  if (agent.unattended !== false) return null;
  if (!person.editsTasks) return `'${agent.name}' is a workstation agent: only users who edit tasks run tasks on it. Choose an unattended robot agent`;
  if (person.managesAgents || agent.ownerUserId === person.id) return null;
  return agent.ownerUserId === null
    ? `'${agent.name}' is a workstation agent without an owner: an agent manager sets its owner on the Agents page`
    : `'${agent.name}' is another person's workstation agent: only its owner and agent managers run tasks on it`;
}

/**
 * Capturing reads the agent machine's screen, windows, files and browser tabs. Workstations: their
 * owner and agent managers. Robots: agent managers, and people who edit tasks when the robot
 * allows capture (Agents page). Null when the person may capture on it.
 */
export function captureRefusal(agent: AgentAccessFields, person: AgentUser): string | null {
  if (person.managesAgents) return null;
  if (agent.unattended === false) {
    if (agent.ownerUserId === person.id) return null;
    return agent.ownerUserId === null
      ? `'${agent.name}' is a workstation agent without an owner: an agent manager sets its owner on the Agents page`
      : `'${agent.name}' is another person's workstation agent: only its owner and agent managers capture on it`;
  }
  return agent.allowCapture ? null : `Capturing on the robot agent '${agent.name}' is not allowed: an agent manager can allow it on the Agents page`;
}

/** The agents an "any agent" run by hand may go to: robots, and the person's own workstations. */
export function manualRunAgentsWhere(person: AgentUser): Prisma.AgentWhereInput {
  return person.editsTasks ? { OR: [...(ROBOT_AGENT_WHERE.OR ?? []), { unattended: false, ownerUserId: person.id }] } : ROBOT_AGENT_WHERE;
}

/**
 * Schedules and triggers run with nobody present, so they need unattended robot agents:
 * a workstation agent is refused as their target, and so is a group whose members
 * are all workstations. A group with robots may also hold workstations; runs then go to the robots.
 */
export async function assertRobotTarget(prisma: PrismaClient, agentId: number | null, agentGroupId: number | null, what: 'Schedules' | 'Triggers'): Promise<void> {
  if (agentId !== null) {
    const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { name: true, unattended: true } });
    if (agent?.unattended === false) {
      throw AppError.badRequest(`'${agent.name}' is a workstation agent. ${what} run on unattended robot agents: choose a robot agent`);
    }
  }
  if (agentGroupId !== null) {
    const [members, robots] = await Promise.all([
      prisma.agentGroupMember.count({ where: { agentGroupId } }),
      prisma.agentGroupMember.count({ where: { agentGroupId, agent: ROBOT_AGENT_WHERE } }),
    ]);
    if (members > 0 && robots === 0) {
      throw AppError.badRequest(`Every agent of this group is a workstation agent. ${what} run on unattended robot agents: add a robot agent to the group or choose another`);
    }
  }
}
