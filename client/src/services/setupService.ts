import {
  completeSetupResponseSchema,
  databaseCheckSchema,
  setupStatusSchema,
  type CompleteSetupRequest,
  type CompleteSetupResponse,
  type DatabaseCheck,
  type DatabaseConnectionInput,
  type SetupStatus,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const setupService = {
  /**
   * Plain fetch, before any session handling: while the server is not set up, every other API
   * call answers 503. A failed request counts as "set up" so the normal app shows its own error.
   */
  async status(): Promise<SetupStatus> {
    try {
      const response = await fetch('/api/setup/status', { credentials: 'same-origin' });
      if (!response.ok) return { setupRequired: false, fromThisMachine: false };
      return setupStatusSchema.parse(await response.json());
    } catch {
      return { setupRequired: false, fromThisMachine: false };
    }
  },

  async testDatabase(connection: DatabaseConnectionInput): Promise<DatabaseCheck> {
    const { data } = await httpClient.post<unknown>('/setup/test-database', connection, { timeout: 60_000 });
    return databaseCheckSchema.parse(data);
  },

  /** The connection the server installer prepared; its password stays on the server. */
  async testPreparedDatabase(): Promise<DatabaseCheck> {
    const { data } = await httpClient.post<unknown>('/setup/test-prepared-database', {}, { timeout: 60_000 });
    return databaseCheckSchema.parse(data);
  },

  /** Creating the database and its tables can take a while on a slow server. */
  async complete(request: CompleteSetupRequest): Promise<CompleteSetupResponse> {
    const { data } = await httpClient.post<unknown>('/setup/complete', request, { timeout: 0 });
    return completeSetupResponseSchema.parse(data);
  },
};
