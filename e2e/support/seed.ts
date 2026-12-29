/**
 * Brings the Botream_E2E schema up to date and resets it to the known state the browser tests
 * expect: the four default roles (Admin, Developer, Runner, User with their default permissions)
 * with one user each (username = role name, lower case).
 */
import globalSetup from '../../tests/server-tests/setup/global-setup.js';
import { createTestApp, resetData } from '../../tests/server-tests/setup/helpers.js';

globalSetup();
const app = await createTestApp({ realtime: false, scheduler: false });
try {
  await resetData(app);
} finally {
  await app.close();
}
