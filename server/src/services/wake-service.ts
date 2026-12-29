import { createSocket } from 'node:dgram';
import type { FastifyBaseLogger } from 'fastify';
import { AGENT_EVENTS, wakeTargetsOf, type WakeTarget } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';

/** The UDP port Wake-on-LAN packets go to (network cards listen on any; 9 is the custom). */
export const WAKE_PORT = 9;
const LIMITED_BROADCAST = '255.255.255.255';
/** Online agents asked to pass the packets on, per network. */
const RELAYS_PER_NETWORK = 2;

/** Sends one UDP datagram (node:dgram here; the tests record them instead). */
export interface WakeSender {
  send(packet: Buffer, address: string, port: number): Promise<void>;
}

/** Six 0xFF bytes, then the MAC address sixteen times. */
export function magicPacket(mac: string): Buffer {
  const address = Buffer.from(mac.replaceAll(/[:-]/g, ''), 'hex');
  if (address.length !== 6) throw new Error(`Invalid MAC address: ${mac}`);
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let copy = 0; copy < 16; copy++) address.copy(packet, 6 + copy * 6);
  return packet;
}

export const udpWakeSender: WakeSender = {
  send: (packet, address, port) =>
    new Promise<void>((resolve, reject) => {
      const socket = createSocket('udp4');
      const fail = (error: Error) => {
        socket.close();
        reject(error);
      };
      socket.once('error', fail);
      socket.bind(0, () => {
        socket.setBroadcast(true);
        socket.send(packet, port, address, (error) => {
          if (error) return fail(error);
          socket.close();
          resolve();
        });
      });
    }),
};

export function parseWakeTargets(json: string | null): WakeTarget[] {
  if (!json) return [];
  try {
    return wakeTargetsOf(JSON.parse(json));
  } catch {
    return [];
  }
}

export interface WakeResult {
  /** The offline agents packets were sent for. */
  agents: string[];
  /** How many online agents passed the packets on in their networks. */
  relays: number;
}

/**
 * Wakes sleeping or switched-off agent machines with Wake-on-LAN. The packets go out twice: from
 * the server (to each card's network broadcast address and to its own network), and through
 * online agents in the same networks, because routers seldom pass broadcasts between networks.
 * The machine's network card and firmware must allow waking (see the agent installation guide).
 */
export class WakeService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly log: FastifyBaseLogger,
    private readonly sender: WakeSender = udpWakeSender,
  ) {}

  /** Wakes those of the agents that are offline and reported their network cards. */
  async wake(agentIds: readonly number[]): Promise<WakeResult> {
    const offline = agentIds.filter((id) => !this.hub.isAgentConnected(id));
    if (offline.length === 0) return { agents: [], relays: 0 };
    const sleeping = (
      await this.prisma.agent.findMany({ where: { id: { in: offline }, isActive: true, wakeTargetsJson: { not: null } }, select: { name: true, wakeTargetsJson: true } })
    )
      .map((agent) => ({ name: agent.name, targets: parseWakeTargets(agent.wakeTargetsJson) }))
      .filter((agent) => agent.targets.length > 0);
    const targets = sleeping.flatMap((agent) => agent.targets);
    if (targets.length === 0) return { agents: [], relays: 0 };

    await Promise.all(targets.map((target) => this.sendFromServer(target)));
    return { agents: sleeping.map((agent) => agent.name), relays: await this.relay(targets) };
  }

  private async sendFromServer(target: WakeTarget): Promise<void> {
    const packet = magicPacket(target.mac);
    for (const address of new Set([target.broadcast, LIMITED_BROADCAST])) {
      try {
        await this.sender.send(packet, address, WAKE_PORT);
      } catch (error) {
        // E.g. no route to that network from the server: the relays may still reach it.
        this.log.debug({ err: error, mac: target.mac, address }, 'Wake-on-LAN packet not sent');
      }
    }
  }

  /** Asks online agents that share a network with the targets to send the packets there too. */
  private async relay(targets: readonly WakeTarget[]): Promise<number> {
    const online = await this.prisma.agent.findMany({
      where: { id: { in: this.hub.connectedAgentIds() }, isActive: true, approvalStatus: 'Approved', wakeTargetsJson: { not: null } },
      orderBy: { name: 'asc' },
      select: { id: true, wakeTargetsJson: true },
    });
    const relaysPerNetwork = new Map<string, number>();
    let relays = 0;
    for (const agent of online) {
      const networks = new Set(parseWakeTargets(agent.wakeTargetsJson).map((card) => card.broadcast));
      const reachable = targets.filter((target) => networks.has(target.broadcast) && (relaysPerNetwork.get(target.broadcast) ?? 0) < RELAYS_PER_NETWORK);
      if (reachable.length === 0) continue;
      if (!this.hub.emitToAgent(agent.id, AGENT_EVENTS.wake, { targets: reachable })) continue;
      relays++;
      for (const network of new Set(reachable.map((target) => target.broadcast))) relaysPerNetwork.set(network, (relaysPerNetwork.get(network) ?? 0) + 1);
    }
    return relays;
  }
}
