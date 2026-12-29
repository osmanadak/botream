import { authResponseSchema, userDtoSchema, type AuthResponse, type LoginRequest, type UserDto } from '@botream/shared';
import { useAuthStore } from '@/store/authStore';
import { httpClient, refreshSession } from './httpClient';

export const authService = {
  async login(credentials: LoginRequest): Promise<AuthResponse> {
    const { data } = await httpClient.post<unknown>('/auth/login', credentials);
    const session = authResponseSchema.parse(data);
    useAuthStore.getState().setSession(session);
    return session;
  },

  /** Restores the session from the refresh cookie (e.g. after a page reload). */
  restoreSession: refreshSession,

  async logout(): Promise<void> {
    try {
      await httpClient.post('/auth/logout');
    } finally {
      useAuthStore.getState().clearSession();
    }
  },

  async me(): Promise<UserDto> {
    const { data } = await httpClient.get<unknown>('/auth/me');
    return userDtoSchema.parse(data);
  },
};
