import { create } from 'zustand';
import type { AuthResponse, RoleName, UserDto } from '@task1/shared';

export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous';

interface AuthState {
  status: AuthStatus;
  /** Kept in memory only; the refresh token lives in an httpOnly cookie. */
  accessToken: string | null;
  user: UserDto | null;
  setSession: (session: AuthResponse) => void;
  clearSession: () => void;
  hasRole: (...roles: RoleName[]) => boolean;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  status: 'unknown',
  accessToken: null,
  user: null,
  setSession: (session) =>
    set({ status: 'authenticated', accessToken: session.accessToken, user: session.user }),
  clearSession: () => set({ status: 'anonymous', accessToken: null, user: null }),
  hasRole: (...roles) => {
    const role = get().user?.role;
    return role !== undefined && roles.includes(role);
  },
}));
