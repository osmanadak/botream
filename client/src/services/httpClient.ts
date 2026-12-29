import axios, { AxiosHeaders, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { authResponseSchema, type AuthResponse } from '@botream/shared';
import { useAuthStore } from '@/store/authStore';

const API_BASE_URL = '/api';

/** Single axios instance used by every service. */
export const httpClient = axios.create({ baseURL: API_BASE_URL, timeout: 30_000, withCredentials: true });

/** Bare instance for the refresh call so it never goes through the retry interceptor. */
const sessionClient = axios.create({ baseURL: API_BASE_URL, timeout: 30_000, withCredentials: true });

let pendingRefresh: Promise<AuthResponse | null> | null = null;

/**
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one request,
 * so the server sees a single rotation.
 */
export function refreshSession(): Promise<AuthResponse | null> {
  pendingRefresh ??= sessionClient
    .post<unknown>('/auth/refresh')
    .then(({ data }) => {
      const session = authResponseSchema.parse(data);
      useAuthStore.getState().setSession(session);
      return session;
    })
    .catch(() => {
      useAuthStore.getState().clearSession();
      return null;
    })
    .finally(() => {
      pendingRefresh = null;
    });
  return pendingRefresh;
}

httpClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers = AxiosHeaders.from(config.headers);
    config.headers.set('Authorization', `Bearer ${token}`);
  }
  return config;
});

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

httpClient.interceptors.response.use(undefined, async (error: AxiosError) => {
  const config = error.config as RetriableConfig | undefined;
  const isAuthEndpoint = config?.url?.startsWith('/auth/login') || config?.url?.startsWith('/auth/refresh');

  if (error.response?.status === 401 && config && !config._retried && !isAuthEndpoint) {
    config._retried = true;
    const session = await refreshSession();
    if (session) return httpClient(config);
  }
  throw error;
});
