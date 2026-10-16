import type { SelectorHealthReport } from '../../packages/shared/dist/index.js';
import { taskFromDsl } from '../support/editor';
import { expect, test, tokenFor } from '../support/fixtures';

/**
 * Selector health: only what needs attention is listed, and a row opens the command in the
 * workspace its run used (here the local copy), selected and scrolled into view. The report comes
 * from a stub: element checks are recorded by agents during runs.
 */
test('a selector health row opens the command in its workspace, selected', async ({ adminPage: page }) => {
  const token = await tokenFor('admin');
  const lines = Array.from({ length: 40 }, (_, index) => `log --message:"step ${index + 1}"`);
  const id = await taskFromDsl(token, `E2E selector health ${Date.now() % 1_000_000}`, [...lines, 'capture --action:click --dompath:"//button[@id=\'save\']"'].join('\n'));

  const report: SelectorHealthReport = {
    summary: { days: 7, checked: 4, statuses: { Broken: 1, Healed: 0, Fallback: 0, Drifting: 0, Healthy: 3 }, healedSteps: 0, fallbackSteps: 0, preventedFailures: 0 },
    items: [
      {
        commandId: 'c41',
        taskId: id,
        taskName: 'Orders',
        workspace: 'local',
        line: 41,
        commandType: 'capture',
        summary: "click //button[@id='save']",
        kind: 'web',
        status: 'Broken',
        lastScore: null,
        minScore: null,
        runs: 1,
        lastAt: new Date().toISOString(),
        lastExecutionId: '1',
      },
    ],
  };
  await page.route('**/api/selector-health?*', (route) => route.fulfill({ json: report }));
  await page.goto('/selector-health');

  // Healthy selectors are counted, not listed or offered as a filter.
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.locator('.ant-select', { hasText: 'All statuses' }).locator('.ant-select-selector').click();
  await expect(page.locator('.ant-select-item-option', { hasText: 'Broken (1)' })).toBeVisible();
  await expect(page.locator('.ant-select-item-option', { hasText: 'Healthy' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  const row = page.getByRole('row', { name: /Orders/ });
  await expect(row.getByText('Local')).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${id}\\?ws=local&command=c41$`));
  const block = page.locator('[data-row-id="c41"]').first();
  await expect(block.locator('[aria-selected="true"]').or(page.locator('[data-row-id="c41"][aria-selected="true"]')).first()).toBeVisible();
  await expect(block).toBeInViewport();
  await expect(page.locator('[data-panel]').last().getByText('Capture', { exact: true }).first()).toBeVisible();
});
