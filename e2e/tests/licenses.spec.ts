import { E2E_SERVER_KEY, signedLicense } from '../support/license-key';
import { api, apiStatus, dbTask, expect, signIn, test, tokenFor } from '../support/fixtures';

/**
 * Licensing: the Licenses page is for the Admin role only, the trial banner, uploading a signed
 * license file (signed with the test key the browser-test API trusts) with its usage bars, and an
 * expired trial blocking runs in the Run dialog.
 */
test.describe.configure({ mode: 'serial' });

test('the Licenses page is for the Admin role only, not for other user managers', async ({ browser }) => {
  const adminToken = await tokenFor('admin');
  const stamp = Date.now() % 100000;
  await api('POST', '/api/roles', adminToken, {
    name: `E2E User managers ${stamp}`,
    description: null,
    permissions: ['users.manage'],
    directoryGroups: [],
  });
  const username = `e2e-usermgr-${stamp}`;
  const user = await api<{ id: number }>('POST', '/api/users', adminToken, {
    username,
    email: `${username}@test.local`,
    password: 'Passw0rd-Test',
    roles: [`E2E User managers ${stamp}`],
    isActive: true,
  });

  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await signIn(page, username);
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /Users/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Roles/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Licenses/ })).toHaveCount(0);
    await expect(page.getByText(/Botream runs as a trial until/)).toHaveCount(0);
    await page.goto('/admin/licenses');
    await expect(page.getByText('Only members of the Admin role can see and upload the license.')).toBeVisible();
    const token = await tokenFor(username);
    expect(await apiStatus('GET', '/api/license', token)).toBe(403);
    expect(await apiStatus('POST', '/api/license', token, { content: signedLicense().text })).toBe(403);
    expect(await apiStatus('GET', '/api/license/status', token)).toBe(200);
  } finally {
    await context.close();
    await api('PUT', `/api/users/${user.id}`, adminToken, { isActive: false });
  }
});

test('shows the trial, installs a signed license and shows the usage against it', async ({ adminPage: page }) => {
  dbTask('fresh-trial');
  await page.reload();
  const banner = page.getByRole('alert').filter({ hasText: 'Botream runs as a trial until' });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('30 days left');
  await banner.getByRole('button', { name: 'Licenses' }).click();
  await expect(page).toHaveURL(/\/admin\/licenses$/);
  await expect(page.getByRole('heading', { name: 'Licenses' })).toBeVisible();
  await expect(page.getByText(/No license is installed: Botream runs as a 30-day trial/)).toBeVisible();
  await expect(page.getByText(/\(no limit during the trial\)/).first()).toBeVisible();
  await expect(page.getByText('No license has been uploaded yet')).toBeVisible();
  // The key licenses are issued for, to copy and send.
  await expect(page.getByTestId('server-key')).toHaveText(E2E_SERVER_KEY);

  // A license made for another server is refused.
  await page.locator('input[type="file"]').setInputFiles({ name: 'other.lic', mimeType: 'application/octet-stream', buffer: Buffer.from(signedLicense({ serverKey: 'HB8EW-C5GJP-7K3QD-M2XRA-9TV4N' }).text) });
  await expect(page.getByText(/This license was issued for another server \(server key HB8EW-C5GJP-7K3QD-M2XRA-9TV4N\)/)).toBeVisible();

  // A file that is not signed with the trusted key is refused with a clear message.
  const forged = JSON.parse(signedLicense().text) as { license: { runners: number } };
  forged.license.runners = 999;
  await page.locator('input[type="file"]').setInputFiles({ name: 'forged.lic', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(forged)) });
  await expect(page.getByText('The license was not installed')).toBeVisible();
  await expect(page.getByText(/signature is not valid/)).toBeVisible();

  // The signed file: confirm, install.
  const { text, license } = signedLicense({ customer: 'E2E Robotics', administrators: 3, botCreators: 4, runners: 10, notes: 'Browser tests' });
  await page.locator('input[type="file"]').setInputFiles({ name: 'e2e.lic', mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  const confirm = page.getByRole('dialog', { name: 'Install this license?' });
  await expect(confirm.getByText('The signature of e2e.lic is valid.', { exact: false })).toBeVisible();
  await expect(confirm.getByText(license.licenseId)).toBeVisible();
  await confirm.getByRole('button', { name: 'Install license' }).click();
  await expect(page.getByText('License installed for E2E Robotics')).toBeVisible();

  await expect(page.getByText('Valid', { exact: true })).toBeVisible();
  await expect(page.getByText('In force', { exact: true })).toBeVisible();
  // Usage bars: the seeded users (one Admin, one Developer) against the counts of the license.
  await expect(page.getByText(/^\d+ of 3$/)).toBeVisible();
  await expect(page.getByText(/^\d+ of 4$/)).toBeVisible();
  await expect(page.getByText(/^\d+ of 10$/)).toBeVisible();
  await expect(page.locator('.ant-progress')).toHaveCount(3);
  // A valid license far from its end needs no banner.
  await expect(page.getByText(/Botream runs as a trial until/)).toHaveCount(0);
});

test('an expired trial blocks runs in the Run dialog and on the server', async ({ adminPage: page }) => {
  const adminToken = await tokenFor('admin');
  const task = await api<{ id: number }>('POST', '/api/tasks', adminToken, { name: `E2E license run ${Date.now()}` });
  await api('PUT', `/api/tasks/${task.id}/draft`, adminToken, { commands: [{ id: 'l', type: 'log', params: { message: 'hello' } }] });

  dbTask('expire-trial');
  try {
    await page.goto(`/tasks/${task.id}`);
    await expect(page.getByRole('alert').filter({ hasText: /The Botream trial expired on .*: tasks cannot run/ })).toBeVisible();
    await page.getByRole('button', { name: /^caret-right Run$/ }).click();
    const dialog = page.getByRole('dialog', { name: /^Run E2E license run/ });
    await expect(dialog.getByText(/The Botream trial expired on/)).toBeVisible();
    await expect(dialog.getByText(/Tasks cannot run until an administrator uploads a new license/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    const refused = await fetch('http://localhost:3200/api/executions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ taskId: task.id, workspace: 'local' }),
    });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toMatch(/trial expired/);
  } finally {
    dbTask('fresh-trial');
  }
});
