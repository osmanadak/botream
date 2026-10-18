import { api, expect, test, tokenFor } from '../support/fixtures';

/** A work queue trigger is set up in the trigger form: the queue (with its new items) and the runs at once. */
test('creates a work queue trigger', async ({ adminPage: page }) => {
  const token = await tokenFor('admin');
  const suffix = Date.now() % 1_000_000;
  const queueName = `E2E Invoices ${suffix}`;
  const queue = await api<{ id: number }>('POST', '/api/queues', token, { name: queueName });
  const task = await api<{ id: number }>('POST', '/api/tasks', token, { name: `E2E queue worker ${suffix}` });
  await api('POST', `/api/tasks/${task.id}/versions`, token, {
    baseVersionNumber: null,
    commands: [{ id: 'l', type: 'log', params: { message: 'works the queue' } }],
  });
  await api('POST', `/api/queues/${queue.id}/items`, token, [{ data: { no: 1 } }, { data: { no: 2 } }]);

  await page.goto('/triggers');
  await page.getByRole('button', { name: /New trigger/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Work queue', { exact: true }).click();
  await dialog.getByLabel('Name').fill(`E2E queue trigger ${suffix}`);
  await dialog.getByLabel('Task').fill(`E2E queue worker ${suffix}`);
  await page.locator('.ant-select-item-option', { hasText: `E2E queue worker ${suffix}` }).click();
  await dialog.getByLabel('Queue', { exact: true }).fill(queueName);
  await expect(page.locator('.ant-select-item-option', { hasText: `${queueName} (2 new)` })).toBeVisible();
  await page.locator('.ant-select-item-option', { hasText: queueName }).click();
  await dialog.getByLabel('Runs at once').fill('3');
  // Switched off, so no agent is needed here.
  await dialog.getByLabel('Active').click();
  await dialog.getByRole('button', { name: 'Create' }).click();

  const row = page.getByRole('row', { name: new RegExp(`E2E queue trigger ${suffix}`) });
  await expect(row).toBeVisible();
  await expect(row.getByText(`New items in ${queueName}, up to 3 runs at once`)).toBeVisible();
});
