import { api, apiStatus, expect, signIn, test, tokenFor } from '../support/fixtures';

/**
 * Roles made of permissions: the Roles page (create, edit, delete refused while in use, Admin
 * locked), users with several roles, and the menu and the server following the permissions at
 * once, without signing in again.
 */
test('makes a role, gives it as a second role, and the menu and the server follow its permissions', async ({ adminPage: page, browser }) => {
  const roleName = `E2E Planner ${Date.now() % 100000}`;

  await page.goto('/admin/roles');
  await expect(page.getByRole('heading', { name: 'Roles & permissions' })).toBeVisible();

  // Admin is built in: every permission, cannot be deleted or changed.
  const adminRow = page.getByRole('row', { name: /Admin/ }).filter({ hasText: 'All permissions' });
  await expect(adminRow.getByRole('button', { name: 'Delete Admin' })).toBeDisabled();
  await adminRow.getByRole('button', { name: 'Edit Admin' }).click();
  const adminDrawer = page.getByRole('dialog', { name: 'Edit role: Admin' });
  await expect(adminDrawer.getByText('All permissions — cannot be changed')).toBeVisible();
  await expect(adminDrawer.getByRole('textbox', { name: 'Name', exact: true })).toBeDisabled();
  await expect(adminDrawer.getByRole('checkbox', { name: 'All permissions of Tasks' })).toBeDisabled();
  await adminDrawer.getByRole('button', { name: 'Cancel' }).click();

  // A new role with two permissions.
  await page.getByRole('button', { name: 'New role' }).click();
  const drawer = page.getByRole('dialog', { name: 'New role' });
  await drawer.getByRole('textbox', { name: 'Name', exact: true }).fill(roleName);
  await drawer.getByLabel('Description').fill('Plans the runs');
  await drawer.getByText('Manage schedules', { exact: true }).click();
  await drawer.getByText('See all runs', { exact: true }).click();
  await expect(drawer.getByText('2 of 17 permissions.', { exact: false })).toBeVisible();
  await drawer.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText(`${roleName} created`)).toBeVisible();
  const roleRow = page.getByRole('row', { name: new RegExp(roleName) });
  await expect(roleRow.getByText('2 of 17')).toBeVisible();
  await expect(roleRow.getByRole('button', { name: `Delete ${roleName}` })).toBeEnabled();

  // The seeded "user" (role User: dashboard and Inbox only) gets it as a second role.
  await page.goto('/admin/users');
  await page.getByRole('row', { name: /user@test\.local/ }).dblclick();
  const userDialog = page.getByRole('dialog', { name: 'Edit user: user' });
  await userDialog.getByLabel('Roles').click();
  await page.locator('.ant-select-dropdown:visible').getByText(roleName, { exact: true }).click();
  await page.keyboard.press('Escape');
  await userDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('User updated')).toBeVisible();
  await expect(page.getByRole('row', { name: /user@test\.local/ }).getByText(roleName)).toBeVisible();

  // In use: the role cannot be deleted.
  await page.goto('/admin/roles');
  await expect(page.getByRole('row', { name: new RegExp(roleName) }).getByRole('button', { name: `Delete ${roleName}` })).toBeDisabled();

  // The user sees what the two roles allow together.
  const userContext = await browser.newContext();
  const userPage = await userContext.newPage();
  try {
    await signIn(userPage, 'user');
    const menu = userPage.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /Executions/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Schedules/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Tasks/ })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: /Roles/ })).toHaveCount(0);
    await expect(userPage.getByRole('button', { name: 'Licenses' })).toHaveCount(0); // the trial banner is for admins
    await userPage.goto('/schedules');
    await expect(userPage.getByRole('heading', { name: 'Schedules' })).toBeVisible();
    const userToken = await tokenFor('user');
    expect(await apiStatus('GET', '/api/tasks', userToken)).toBe(403);

    // The administrator adds Edit tasks to the role: the same session gets it without signing in again.
    await page.getByRole('row', { name: new RegExp(roleName) }).getByRole('button', { name: `Edit ${roleName}` }).click();
    const editDrawer = page.getByRole('dialog', { name: `Edit role: ${roleName}` });
    await editDrawer.getByText('Edit tasks', { exact: true }).click();
    await editDrawer.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(`${roleName} saved`)).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(roleName) }).getByText('3 of 17')).toBeVisible();

    expect(await apiStatus('GET', '/api/tasks', userToken)).toBe(200);
    // Coming back to the tab brings the new permissions to the menu (no reload, no new sign-in).
    await userPage.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(userPage.getByRole('menu').getByRole('menuitem', { name: /Tasks/ })).toBeVisible();
    await userPage.getByRole('menu').getByRole('menuitem', { name: /Tasks/ }).click();
    await expect(userPage.getByRole('button', { name: 'New task' })).toBeVisible();
  } finally {
    await userContext.close();
  }

  // Take the role back and delete it.
  const adminToken = await tokenFor('admin');
  const users = await api<{ items: { id: number; username: string }[] }>('GET', '/api/users?search=user&pageSize=50', adminToken);
  const seeded = users.items.find((user) => user.username === 'user');
  expect(seeded).toBeDefined();
  await api('PUT', `/api/users/${seeded!.id}`, adminToken, { roles: ['User'] });
  await page.reload();
  const freed = page.getByRole('row', { name: new RegExp(roleName) });
  await freed.getByRole('button', { name: `Delete ${roleName}` }).click();
  await page.getByRole('dialog', { name: `Delete the ${roleName} role?` }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(`${roleName} deleted`)).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(roleName) })).toHaveCount(0);
});

test('refuses a role name that is taken and deleting a role in use through the API', async ({ adminPage: page }) => {
  const adminToken = await tokenFor('admin');
  const roles = await api<{ id: number; name: string; userCount: number }[]>('GET', '/api/roles', adminToken);
  const runner = roles.find((role) => role.name === 'Runner');
  expect(runner?.userCount).toBeGreaterThan(0);
  expect(await apiStatus('DELETE', `/api/roles/${runner!.id}`, adminToken)).toBeGreaterThanOrEqual(400);

  await page.goto('/admin/roles');
  await page.getByRole('button', { name: 'New role' }).click();
  const drawer = page.getByRole('dialog', { name: 'New role' });
  await drawer.getByRole('textbox', { name: 'Name', exact: true }).fill('Developer');
  await drawer.getByRole('button', { name: 'Create' }).click();
  // Shown as the Name field's error (not a toast), and the drawer stays open to correct the name.
  // The `has` locator is resolved inside each form item, so it must not start from the drawer.
  await expect(drawer.locator('.ant-form-item').filter({ has: page.getByRole('textbox', { name: 'Name', exact: true }) }).locator('.ant-form-item-explain-error')).toHaveText(
    "A role named 'Developer' already exists",
  );
  await expect(page.locator('.ant-message').getByText("A role named 'Developer' already exists")).toHaveCount(0);
  await expect(drawer).toBeVisible();
});
