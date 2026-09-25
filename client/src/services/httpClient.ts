import axios from 'axios';

/** Single axios instance used by every service. Auth interceptors are added in Phase 3. */
export const httpClient = axios.create({
  baseURL: '/api',
  timeout: 30_000,
});
