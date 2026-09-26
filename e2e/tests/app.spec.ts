import { expect, PASSWORD, signIn, test } from '../support/fixtures';

test.describe('sign in', () => {
  test('rejects a wrong password and signs in with the right one', async ({ page }) => {
    await page.goto('/tasks');
    await expect(page).toHaveURL(/\/login/); // protected pages send you to the login first

    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText(/invalid username or password/i)).toBeVisible();

    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/(tasks|dashboard)$/);
  });

  test('shows each role only what it may use', async ({ page }) => {
    await signIn(page, 'runner');
    const nav = page.getByRole('navigation').or(page.locator('aside'));
    await expect(nav.getByText('Executions')).toBeVisible();
    await expect(nav.getByText('Tasks')).toHaveCount(0);
    await expect(nav.getByText('Settings')).toHaveCount(0);
    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);
  });
});

test.describe('tasks', () => {
  test('creates a task, writes it in code and saves a version', async ({ adminPage: page }) => {
    const name = `E2E task ${Date.now()}`;
    await page.getByRole('link', { name: 'Tasks' }).or(page.getByText('Tasks', { exact: true })).first().click();
    await page.getByRole('button', { name: 'New task' }).click();
    await page.getByPlaceholder('e.g. Daily invoice import').fill(name);
    await page.getByPlaceholder('What does this automation do?').fill('Created by the browser tests');
    await page.getByRole('button', { name: 'Create and open' }).click();

    await expect(page).toHaveURL(/\/tasks\/\d+$/);
    await expect(page.getByText('Not saved yet')).toBeVisible();

    await page.getByText('Code', { exact: true }).click();
    const editor = page.locator('.monaco-editor').first();
    await editor.click();
    await page.keyboard.press('Control+A');
    // Completions work in the slim Monaco build.
    await page.keyboard.type('lo');
    await page.keyboard.press('Control+Space');
    await expect(page.locator('.suggest-widget.visible')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('log --message:"Hello from the browser tests"');
    await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
    await expect(page.getByText('No problems')).toBeVisible();

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('v1', { exact: true })).toBeVisible();
    await expect(page.getByText('Unsaved changes', { exact: true })).toHaveCount(0);

    // The blocks view shows the same command.
    await page.getByText('Blocks', { exact: true }).click();
    await expect(page.getByText('Hello from the browser tests').first()).toBeVisible();

    await page.getByRole('button', { name: 'Back to tasks' }).click();
    await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  });
});

test.describe('monitoring and administration', () => {
  test('shows the dashboard with metrics and agents', async ({ adminPage: page }) => {
    await expect(page.getByRole('heading', { name: /Welcome back, admin/ })).toBeVisible();
    for (const card of ['Running now', 'Last 24 hours', 'Average run time', 'Agents online']) {
      await expect(page.getByText(card)).toBeVisible();
    }
    await expect(page.getByText('Runs per day')).toBeVisible();
    await page.getByText('30 days').click();
    await expect(page.getByText('Success rate (30 days)')).toBeVisible();
    await page.getByRole('link', { name: 'View all' }).click();
    await expect(page.getByRole('heading', { name: 'Executions' })).toBeVisible();
  });

  test('changes a system setting and finds it in the audit log', async ({ adminPage: page }) => {
    await page.goto('/admin/settings');
    const retention = page.locator('.ant-input-number-input').first();
    await retention.fill('45');
    await expect(page.getByText('Unsaved').first()).toBeVisible();
    await page.getByRole('button', { name: /Save changes/ }).click();
    await expect(page.getByText('Settings saved')).toBeVisible();
    await expect(page.getByText(/Changed .* by admin/).first()).toBeVisible();

    await page.goto('/admin/audit');
    await expect(page.getByText('Settings update').first()).toBeVisible();
    await expect(page.getByText(/executions\.retentionDays: 45/)).toBeVisible();
  });

  test('reports system health', async ({ adminPage: page }) => {
    await page.goto('/admin/health');
    await expect(page.getByText('SQL Server', { exact: true })).toBeVisible();
    await expect(page.getByText('Healthy').first()).toBeVisible();
  });
});
