import { io, type Socket } from 'socket.io-client';
import { MONITOR_NAMESPACE } from '@botream/shared';
import { useAuthStore } from '@/store/authStore';
import { refreshSession } from './httpClient';

let socket: Socket | null = null;

/**
 * The shared live-update connection (`/monitor`). It sends the current access token on every
 * (re)connect and refreshes it once when the server rejects an expired one.
 */
export function getMonitorSocket(): Socket {
  if (socket) return socket;
  const created = io(MONITOR_NAMESPACE, {
    auth: (callback) => callback({ token: useAuthStore.getState().accessToken }),
    transports: ['websocket'],
  });
  created.on('connect_error', (error) => {
    if (error.message !== 'Authentication required') return;
    void refreshSession().then((session) => {
      if (session) created.connect();
    });
  });
  socket = created;
  return created;
}

function closeMonitorSocket(): void {
  socket?.disconnect();
  socket = null;
}

// On logout (or an expired session) the next user must never inherit the connection.
useAuthStore.subscribe((state) => {
  if (state.status === 'anonymous') closeMonitorSocket();
});
