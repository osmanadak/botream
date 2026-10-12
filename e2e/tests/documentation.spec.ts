import { API, api, expect, test, tokenFor } from '../support/fixtures';

/**
 * Task documentation: the window opens from the task list and the editor, the written parts are
 * edited (with a preview) and saved, the generated summary follows the task, and the PDF downloads.
 */
test('documents a task: edit and save the notes, see the generated summary, download the PDF', async ({ adminPage: page }) => {
  const token = await tokenFor('admin');
  const name = `E2E documented ${Date.now() % 100000}`;
  const task = await api<{ id: number }>('POST', '/api/tasks', token, { name });
  await api('PUT', `/api/tasks/${task.id}/draft`, token, {
    commands: [
      { id: 's', type: 'step', params: { description: 'Open the portal' }, body: [{ id: 'b', type: 'browser', params: { action: 'open', url: 'https://portal.example.com', output: 'page' } }] },
      { id: 'l', type: 'log', params: { message: 'done' } },
    ],
  });
  await api('POST', `/api/tasks/${task.id}/push`, token, { notes: 'First' });

  // From the task list's row menu.
  await page.goto('/tasks?ws=public');
  const row = page.getByRole('row', { name: new RegExp(name) });
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Documentation' }).click();
  const drawer = page.getByRole('dialog', { name: 'Documentation' });
  await expect(drawer.getByText('Generated from version 1 on', { exact: false })).toBeVisible();
  await expect(drawer.getByText('Open the portal').first()).toBeVisible();
  await expect(drawer.getByText('Technical summary')).toBeVisible();
  // No AI model in the test setup: the button explains instead of failing.
  await expect(drawer.getByRole('button', { name: 'Improve with AI' })).toBeDisabled();

  // Edit with a preview, then save.
  await drawer.getByRole('button', { name: 'Edit' }).click();
  await drawer.getByRole('textbox', { name: 'Technical description' }).fill('## Purpose\n\nOpens the **portal** and logs.');
  await drawer.getByRole('textbox', { name: 'Developer notes' }).fill('- The portal is slow on Mondays');
  await expect(drawer.getByText('Opens the').first()).toBeVisible();
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Documentation saved')).toBeVisible();
  await expect(drawer.getByText('The portal is slow on Mondays')).toBeVisible();
  await expect(drawer.getByText('Last saved by admin on', { exact: false })).toBeVisible();

  // Download PDF: a PDF file named after the task.
  const downloading = page.waitForEvent('download');
  await drawer.getByRole('button', { name: 'Download PDF' }).first().click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);

  // The API answers with a PDF.
  const response = await fetch(`${API}/api/tasks/${task.id}/documentation.pdf?lang=tr`, { headers: { authorization: `Bearer ${token}` } });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/pdf');
  expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');

  // From the editor's toolbar.
  await page.goto(`/tasks/${task.id}?ws=public`);
  await page.getByRole('button', { name: 'Documentation' }).click();
  await expect(page.getByRole('dialog', { name: 'Documentation' }).getByText('The portal is slow on Mondays')).toBeVisible();
});
