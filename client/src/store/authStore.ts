import { create } from 'zustand';
import type { AuthResponse, Permission, UserDto } from '@botream/shared';

export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous';

interface AuthState {
  status: AuthStatus;
  /** Kept in memory only; the refresh token lives in an httpOnly cookie. */
  accessToken: string | null;
  user: UserDto | null;
  setSession: (session: AuthResponse) => void;
  clearSession: () => void;
  /** True when the signed-in user has any of the given permissions (the union of all their roles). */
  can: (...permissions: Permission[]) => boolean;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  status: 'unknown',
  accessToken: null,
  user: null,
  setSession: (session) =>
    set({ status: 'authenticated', accessToken: session.accessToken, user: session.user }),
  clearSession: () => set({ status: 'anonymous', accessToken: null, user: null }),
  can: (...permissions) => {
    const granted = get().user?.permissions;
    return granted !== undefined && permissions.some((permission) => granted.includes(permission));
  },
}));
