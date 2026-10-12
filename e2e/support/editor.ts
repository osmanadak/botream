import type { Locator, Page } from '@playwright/test';
import { parseDsl, serializeDsl } from '../../packages/shared/dist/index.js';
import { api, expect } from './fixtures';

/** A local task made from DSL text through the API; its blocks get the ids c1, c2, … in order. */
export async function taskFromDsl(token: string, name: string, dsl: string): Promise<number> {
  let next = 0;
  const parsed = parseDsl(dsl, { createId: () => `c${++next}` });
  if (parsed.diagnostics.some((problem) => problem.severity === 'error')) {
    throw new Error(`The test task does not parse: ${JSON.stringify(parsed.diagnostics)}`);
  }
  const task = await api<{ id: number }>('POST', '/api/tasks', token, { name });
  await api('PUT', `/api/tasks/${task.id}/draft`, token, { commands: parsed.commands });
  return task.id;
}

/** The editor's three panels: palette, editor, properties. */
export function palettePanel(page: Page): Locator {
  return page.locator('[data-panel]').first();
}

export function propertiesPanel(page: Page): Locator {
  return page.locator('[data-panel]').last();
}

export async function selectBlock(page: Page, id: string): Promise<void> {
  await page.locator(`[data-row-id="${id}"]`).first().click({ position: { x: 60, y: 12 } });
}

/** A field's label in the properties panel (labels also hold the fx button). */
export function fieldLabel(panel: Locator, text: string): Locator {
  return panel.locator('.ant-form-item-label label').filter({ hasText: new RegExp(`^${text}(fx)?$`) });
}

/** A palette entry (its icon tile is part of the accessible name). */
export function paletteItem(page: Page, label: string): Locator {
  return palettePanel(page).getByRole('button', { name: new RegExp(`(^|\\s)${label}$`) });
}

/** Adds a command by searching the palette and clicking it. */
export async function addFromPalette(page: Page, search: string, label: string): Promise<void> {
  const palette = palettePanel(page);
  await palette.getByPlaceholder('Search commands').fill(search);
  await paletteItem(page, label).first().click();
  await palette.getByPlaceholder('Search commands').fill('');
}

/** Chooses an option of an antd Select (its search input is covered by the shown value). */
export async function pick(page: Page, combobox: Locator, option: string): Promise<void> {
  await combobox.click({ force: true });
  const dropdown = page.locator('.ant-select-dropdown:visible');
  const wanted = dropdown.locator('.ant-select-item-option').filter({ hasText: new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first();
  await dropdown.waitFor();
  // Long lists are virtual: scroll until the option is rendered.
  for (let attempt = 0; attempt < 30 && !(await wanted.isVisible()); attempt++) {
    await dropdown.locator('.rc-virtual-list-holder').first().evaluate((holder) => holder.scrollBy(0, 160));
    await page.waitForTimeout(50);
  }
  await wanted.click();
}

/** Saves the local copy and returns the task's DSL as the server keeps it. */
export async function savedDsl(page: Page, token: string, taskId: number): Promise<string> {
  await page.getByRole('button', { name: /^save Save$/ }).click();
  await expect(page.getByText('Saved to your local copy').first()).toBeVisible();
  const task = await api<{ commands: Parameters<typeof serializeDsl>[0] }>('GET', `/api/tasks/${taskId}?workspace=local`, token);
  return serializeDsl(task.commands);
}
