import { MONITOR_EVENTS, type DebugCommand } from '@botream/shared';
import { t } from '@/i18n';
import { getMonitorSocket } from './monitorSocket';

export interface DebugReply {
  ok: boolean;
  message?: string;
}

/** Debug runs are controlled over the live connection (the server passes the commands to the agent). */
export const debugService = {
  async send(command: DebugCommand): Promise<DebugReply> {
    try {
      return (await getMonitorSocket().timeout(15_000).emitWithAck(MONITOR_EVENTS.debugCommand, command)) as DebugReply;
    } catch {
      return { ok: false, message: t('No answer from the server; check the connection') };
    }
  },
};
