import { paletteItem, palettePanel, propertiesPanel, savedDsl, selectBlock, taskFromDsl } from '../support/editor';
import { expect, test, tokenFor } from '../support/fixtures';

/**
 * The Extract data wizard without Chrome, the extension or an agent: the item selector and the
 * columns typed by hand, paging, Finish writing the block, editing it again, and the preview
 * telling that no agent can read the page. Clicking items in a real page stays a manual check.
 */
let token: string;
test.beforeAll(async () => {
  token = await tokenFor('admin');
});

test('builds an Extract data block by hand: items, columns, pages', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E extract ${Date.now() % 1_000_000}`, 'log --message:"start"');
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c1');
  await palettePanel(page).getByPlaceholder('Search commands').fill('extract');
  await paletteItem(page, 'Extract data').click();

  const wizard = page.getByRole('dialog', { name: 'Extract data from a web page' });
  await expect(wizard.getByRole('button', { name: /Click the first item/ })).toBeVisible();
  await expect(wizard.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await wizard.getByPlaceholder("//div[@id='results']/ul/li").fill("//div[@id='results']/ul/li");
  // No browser page is known for the block: the preview asks for clicking in the page.
  await expect(wizard.getByText('Click the items in the page so the wizard can show what it finds there.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();

  // Values: two columns typed in, one renamed, read and path changed, reordered, one removed.
  await expect(wizard.getByRole('button', { name: /Click values/ })).toBeDisabled();
  await expect(wizard.getByText('No columns yet.')).toBeVisible();
  await wizard.getByRole('button', { name: /Add column/ }).click();
  await wizard.getByRole('button', { name: /Add column/ }).click();
  await wizard.getByRole('button', { name: /Add column/ }).click();
  const names = wizard.getByRole('textbox', { name: 'Column name' });
  await expect(names).toHaveCount(3);
  await names.nth(0).fill('Title');
  await wizard.locator('.ant-input-group-wrapper').filter({ hasText: 'In the item' }).nth(0).getByRole('textbox').fill('.//h3');
  await names.nth(1).fill('Link');
  await wizard.locator('.ant-input-group-wrapper').filter({ hasText: 'In the item' }).nth(1).getByRole('textbox').fill('.//a');
  await wizard.getByRole('combobox', { name: 'What to read' }).nth(1).click({ force: true });
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Link address (href)' }).click();
  // A name used twice is refused.
  await names.nth(2).fill('Title');
  await expect(wizard.getByText('Two columns have this name')).toHaveCount(2);
  await wizard.getByRole('button', { name: 'Remove column' }).nth(2).click();
  await expect(names).toHaveCount(2);
  await wizard.getByRole('button', { name: 'Move down' }).first().click();
  await expect(names.nth(0)).toHaveValue('Link');
  await wizard.getByRole('button', { name: 'Move up' }).nth(1).click();
  await expect(names.nth(0)).toHaveValue('Title');
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();

  // Pages: several, with the Next button's selector typed in.
  await wizard.getByText('The data is on several pages: click the Next button').click();
  await wizard.getByPlaceholder("//a[normalize-space()='Next']").fill("//a[normalize-space()='Next']");
  await wizard.getByRole('spinbutton').fill('4');
  await wizard.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(wizard.getByText('The block reads 2 column(s) from every item, page after page (at most 4 pages), into a data table.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByText('The Extract data block reads 2 column(s)')).toBeVisible();

  // The block lists its columns and opens in the wizard again.
  const props = propertiesPanel(page);
  await expect(props.getByText('Link address (href)')).toBeVisible();
  await props.getByRole('button', { name: /Edit as text/ }).click();
  await expect(props.locator('textarea').filter({ hasText: '"name":"Title"' })).toBeVisible();
  await props.getByRole('button', { name: /Show as list/ }).click();

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^capture --action:extract --dompath:"?\/\/div\[@id='results'\]\/ul\/li"?/m);
  expect(dsl).toContain('{"name":"Title","path":".//h3","read":"text"}');
  expect(dsl).toContain('{"name":"Link","path":".//a","read":"href"}');
  expect(dsl).toMatch(/--next:"?\/\/a\[normalize-space\(\)='Next'\]"?/);
  expect(dsl).toMatch(/--maxpages:4/);
  expect(dsl).toMatch(/--output:results\b/);
});

test('the preview says when no agent can read the page', async ({ adminPage: page }) => {
  const id = await taskFromDsl(
    token,
    `E2E extract preview ${Date.now() % 1_000_000}`,
    [
      'browser --action:open --url:"https://shop.example.test/list" --output:session',
      `capture --action:extract --browser:$session$ --dompath:"//ul/li" --columns:[{"name":"Title","path":".//h3","read":"text"}] --output:products`,
    ].join('\n'),
  );
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c2');
  await propertiesPanel(page).getByRole('button', { name: /Edit in wizard/ }).click();
  const wizard = page.getByRole('dialog', { name: 'Extract data from a web page' });
  // An existing extraction opens at its values.
  await expect(wizard.getByRole('textbox', { name: 'Column name' })).toHaveValue('Title');
  await expect(wizard.getByText(/No live preview: /)).toBeVisible();
  await expect(wizard.getByText('The wizard still works; run the task to see the result.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Cancel' }).click();
  await expect(wizard).toBeHidden();
});
