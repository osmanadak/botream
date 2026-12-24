import { expect, test } from '../support/fixtures';

/** The task list's Local / Public views and pulling a task with the tasks it calls. */
const API = 'http://localhost:3200';
const PASSWORD = 'Passw0rd-Test';

async function api<T>(method: string, url: string, token: string | null, body?: object): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${API}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    // Logins are rate limited; the browser tests sign in often.
    if (response.status === 429 && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 6000));
      continue;
    }
    if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
}

/** A public task (created, saved and pushed through the API). */
async function publicTask(token: string, name: string, commands: object[]): Promise<number> {
  const task = await api<{ id: number }>('POST', '/api/tasks', token, { name });
  await api('PUT', `/api/tasks/${task.id}/draft`, token, { commands });
  await api('POST', `/api/tasks/${task.id}/push`, token, {});
  return task.id;
}

test('pulls a task with its dependencies from the public list', async ({ adminPage: page }) => {
  const { accessToken } = await api<{ accessToken: string }>('POST', '/api/auth/login', null, { username: 'admin', password: PASSWORD });
  const stamp = Date.now();
  const child = `E2E child ${stamp}`;
  const parent = `E2E parent ${stamp}`;
  await publicTask(accessToken, child, [{ id: 'l', type: 'log', params: { message: 'child' } }]);
  await publicTask(accessToken, parent, [{ id: 'r', type: 'runtask', params: { name: child } }]);

  await page.goto('/tasks?ws=public');
  const row = page.getByRole('row', { name: new RegExp(parent) });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: `Actions for ${parent}` }).click();
  await page.getByRole('menuitem', { name: 'Pull with dependencies…' }).click();

  const dialog = page.getByRole('dialog', { name: `Pull “${parent}” with dependencies` });
  await expect(dialog.getByText(child)).toBeVisible();
  await expect(dialog.getByText('called directly')).toBeVisible();
  // Clone the child instead of pulling it.
  await dialog.locator('.ant-select').first().click();
  await page.locator('.ant-select-dropdown:visible').getByText('Clone', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Pull' }).click();

  // Opens the pulled copy; the local list shows both.
  await expect(page).toHaveURL(/\?ws=local$/);
  await expect(page.getByText('Local · pulled from v1')).toBeVisible();
  await page.goto('/tasks');
  await expect(page.getByRole('row', { name: new RegExp(parent) }).getByText('Pulled from v1')).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(child) }).getByText('Clone of v1')).toBeVisible();

  // In the public list the parent shows who pulled it.
  await page.locator('.ant-segmented').getByText('Public', { exact: true }).click();
  await expect(page.getByRole('row', { name: new RegExp(parent) }).getByText('You')).toBeVisible();
});

test('exports a task as a package and imports it under a new name', async ({ adminPage: page }) => {
  const { accessToken } = await api<{ accessToken: string }>('POST', '/api/auth/login', null, { username: 'admin', password: PASSWORD });
  const stamp = Date.now();
  const child = `E2E export child ${stamp}`;
  const parent = `E2E export parent ${stamp}`;
  await publicTask(accessToken, child, [{ id: 'l', type: 'log', params: { message: 'child' } }]);
  await publicTask(accessToken, parent, [{ id: 'r', type: 'runtask', params: { name: child } }]);

  await page.goto('/tasks?ws=public');
  await page.getByRole('button', { name: `Actions for ${parent}` }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^botream-.*\.zip$/);
  // Named like the export: the import only takes ZIP files.
  const file = test.info().outputPath('package.zip');
  await download.saveAs(file);

  await page.getByRole('button', { name: 'Import', exact: false }).click();
  const dialog = page.getByRole('dialog', { name: 'Import tasks' });
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();

  // Both tasks exist already, so both get a new name.
  await expect(dialog.getByText('2 imported, 0 skipped, 0 not imported')).toBeVisible();
  await expect(dialog.getByText(`/${child} (2) (renamed from ${child})`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await page.goto('/tasks');
  await expect(page.getByRole('row', { name: new RegExp(`${parent} \\(2\\)`) })).toBeVisible();
});
