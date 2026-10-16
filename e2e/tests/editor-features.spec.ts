import { addFromPalette, fieldLabel, paletteItem, palettePanel, pick, propertiesPanel, savedDsl, selectBlock, taskFromDsl } from '../support/editor';
import { expect, test, tokenFor } from '../support/fixtures';

/**
 * The editor features of the last rounds, clicked through: templates, typed data commands,
 * switch/case/default, retry, loop --index, element conditions, the task error handler and
 * "continue on error", formulas and the formula builder, delay units, object properties,
 * the human task form, the mail account pickers, and the Turkish help.
 */
let token: string;
test.beforeAll(async () => {
  token = await tokenFor('admin');
});

const stamp = () => `${Date.now() % 1_000_000}`;

test('creates a task from a template, and an empty task offers templates, AI and a comment', async ({ adminPage: page }) => {
  await page.goto('/tasks');
  await page.getByRole('button', { name: 'New task' }).click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByText('From a template', { exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Create and open' })).toBeDisabled();
  await dialog.getByRole('option', { name: /Archive files older than N days/ }).click();
  // The preview shows the template's blocks and what to fill in.
  await expect(dialog.getByText('To fill in before the first run')).toBeVisible();
  await expect(dialog.getByText('The folder to clean up')).toBeVisible();
  const name = `E2E template ${stamp()}`;
  await dialog.getByPlaceholder('e.g. Daily invoice import').fill(name);
  await dialog.getByRole('button', { name: 'Create and open' }).click();
  await expect(page).toHaveURL(/\/tasks\/\d+\?ws=local$/);
  await expect(page.locator('[data-row-id]').first()).toBeVisible();
  expect(await page.locator('[data-row-id]').count()).toBeGreaterThan(3);
  await expect(page.getByText('Start building your task')).toHaveCount(0);

  // A blank task: the empty editor offers a template, AI and a comment.
  await page.goto('/tasks');
  await page.getByRole('button', { name: 'New task' }).click();
  const blank = page.getByRole('dialog', { name: 'New task' });
  await blank.getByPlaceholder('e.g. Daily invoice import').fill(`E2E blank ${stamp()}`);
  await blank.getByRole('button', { name: 'Create and open' }).click();
  await expect(page.getByText('Start building your task')).toBeVisible();
  await expect(page.getByRole('button', { name: /Generate with AI/ })).toBeVisible();
  await page.getByRole('button', { name: /Add a comment/ }).click();
  await expect(page.locator('[data-row-id]')).toHaveCount(1);
  await page.keyboard.press('Control+Z');
  await expect(page.getByText('Start building your task')).toBeVisible();
  await page.getByRole('button', { name: /Start from a template/ }).click();
  const picker = page.getByRole('dialog', { name: 'Start from a template' });
  await picker.getByRole('option', { name: /Process work queue items/ }).click();
  await picker.getByRole('button', { name: 'Use template' }).click();
  await expect(page.getByText(/Template added: fill in the marked fields/)).toBeVisible();
  expect(await page.locator('[data-row-id]').count()).toBeGreaterThan(1);
});

test('typed data commands list the variables of their type and make new ones', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E typed ${stamp()}`, ['set --name:total --type:number --value:5', 'set --name:status --type:string --value:Approved'].join('\n'));
  await page.goto(`/tasks/${id}`);
  await palettePanel(page).getByPlaceholder('Search commands').fill('number');
  await expect(paletteItem(page, 'Number')).toBeVisible();
  // The generic variable command is no longer offered for new blocks.
  await palettePanel(page).getByPlaceholder('Search commands').fill('variable');
  await expect(paletteItem(page, 'Variable')).toHaveCount(0);

  await addFromPalette(page, 'number', 'Number');
  const props = propertiesPanel(page);
  await expect(props.getByText('Number', { exact: true }).first()).toBeVisible();
  await pick(page, props.getByRole('combobox').first(), 'Increment');
  // Name lists the number variables only.
  await props.getByRole('combobox').nth(1).click({ force: true });
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await expect(options.filter({ hasText: /^total$/ })).toBeVisible();
  await expect(options.filter({ hasText: /^status$/ })).toHaveCount(0);
  await options.filter({ hasText: /^total$/ }).click();
  // New makes a variable of the type.
  await props.getByRole('button', { name: /New/ }).first().click();
  const add = page.getByRole('dialog').last();
  await expect(add).toBeVisible();
  await add.getByRole('button', { name: 'Cancel' }).click();
  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^number --action:increment --name:total$/m);
});
test('switch sections, retry, loop index and element conditions are edited in the panel', async ({ adminPage: page }) => {
  const id = await taskFromDsl(
    token,
    `E2E flow ${stamp()}`,
    [
      'set --name:status --type:string --value:Approved',
      'set --name:names --type:list --value:["a","b"]',
      'loop --type:list --list:$names$ --variable:name',
      'log --message:"$name$"',
      'endloop',
    ].join('\n'),
  );
  await page.goto(`/tasks/${id}`);

  // Switch: add it (it comes with one case), a second case and the default section.
  await selectBlock(page, 'c1');
  await addFromPalette(page, 'switch', 'Switch');
  const props = propertiesPanel(page);
  await expect(props.getByText('Sections')).toBeVisible();
  await props.getByRole('textbox').first().fill('$status$');
  await props.getByRole('button', { name: /Add case/ }).click();
  // The new case is selected: its value.
  await expect(props.getByRole('button', { name: /Remove case/ })).toBeVisible();
  await props.getByRole('textbox').first().fill('Rejected');
  await page.getByRole('button', { name: /^Case \?/ }).first().click();
  await props.getByRole('textbox').first().fill('Approved');
  await page.getByRole('button', { name: '+ Default' }).click();
  await expect(page.getByRole('button', { name: /^Default/ }).first()).toBeVisible();

  // Retry: times and the interval in seconds.
  await addFromPalette(page, 'retry', 'Retry');
  await expect(fieldLabel(props, 'Times')).toBeVisible();
  await props.getByRole('button', { name: /Optional settings/ }).click();
  await expect(fieldLabel(props, 'Interval between attempts \\(s\\)')).toBeVisible();
  await expect(props.getByText('Interval between keys (ms)')).toHaveCount(0);

  // Loop: the index variable, chosen among the number variables or typed as a new name.
  await selectBlock(page, 'c3');
  await expect(fieldLabel(props, 'Index')).toBeVisible();
  await props.locator('.ant-form-item').filter({ hasText: /^Index/ }).getByRole('combobox').fill('i');

  // If: a web element exists condition shows the selector, Capture and the timeout.
  await addFromPalette(page, 'if', 'If');
  await pick(page, props.getByRole('combobox').first(), 'Web element exists');
  await expect(fieldLabel(props, 'Selector')).toBeVisible();
  await expect(props.getByRole('button', { name: /Capture/ }).first()).toBeVisible();
  await expect(props.getByText('Object properties')).toBeVisible();
  await props.locator('.ant-form-item').filter({ hasText: /^Selector/ }).getByRole('textbox').first().fill("//button[@id='save']");
  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^switch --value:\$status\$/m);
  expect(dsl.match(/^\s*case\b/gm)?.length).toBe(2);
  expect(dsl).toMatch(/^\s*default$/m);
  expect(dsl).toMatch(/^\s*endswitch$/m);
  expect(dsl).toMatch(/^\s*retry\b/m);
  expect(dsl).toMatch(/^loop --type:list --list:\$names\$ --variable:name --index:i$/m);
  expect(dsl).toMatch(/^\s*if --type:elementexists/m);
});

test('if conditions are built as rows joined by and/or, in groups', async ({ adminPage: page }) => {
  const id = await taskFromDsl(
    token,
    `E2E conditions ${stamp()}`,
    ['set --name:total --type:number --value:150', 'set --name:status --type:string --value:New', 'if --condition:"$total$ > 100"', 'log --message:"big"', 'endif'].join('\n'),
  );
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c3');
  const props = propertiesPanel(page);
  await expect(props.getByRole('combobox', { name: 'Value to test' }).first()).toHaveValue('$total$');

  // A value field suggests the variables; Tab leaves it.
  const fill = async (name: 'Value to test' | 'Value to compare with', index: number, value: string) => {
    await props.getByRole('combobox', { name }).nth(index).fill(value);
    await page.keyboard.press('Tab');
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    await expect(props.getByRole('combobox', { name }).nth(index)).toHaveValue(value);
  };

  // A second condition, then a group of two joined by or.
  await props.getByRole('button', { name: 'Add condition' }).click();
  await fill('Value to test', 1, '$status$');
  await pick(page, props.getByRole('combobox', { name: 'Comparison' }).nth(1), 'is not empty');
  await props.getByRole('button', { name: 'Add group' }).first().click();
  await fill('Value to test', 2, '$status$');
  await fill('Value to compare with', 1, 'New');
  await fill('Value to test', 3, '$status$');
  await pick(page, props.getByRole('combobox', { name: 'Comparison' }).nth(3), 'contains');
  await fill('Value to compare with', 2, 'Open');

  // As text, the same expression; back to the rows.
  await props.getByRole('button', { name: 'Edit as text' }).click();
  await expect(props.getByRole('textbox').first()).toHaveValue('$total$ > 100 and $status$ != "" and ($status$ = "New" or $status$ contains "Open")');
  await props.getByRole('button', { name: 'Edit as conditions' }).click();
  await expect(props.getByRole('combobox', { name: 'Value to test' })).toHaveCount(4);

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toContain('if --condition:"$total$ > 100 and $status$ != `"`" and ($status$ = `"New`" or $status$ contains `"Open`")"');
});

test('send keys shows special keys as key caps and inserts them from a key palette', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E keys ${stamp()}`, ['set --name:w --type:window --title:Notepad', 'sendkeys --window:$w$ --keys:"Hello[TAB]x[CTRL+A]"'].join('\n'));
  await page.goto(`/tasks/${id}`);
  // The block shows the keys as key caps.
  const block = page.locator('[data-row-id="c2"]');
  await expect(block.locator('kbd', { hasText: 'Tab' })).toBeVisible();
  await expect(block.locator('kbd', { hasText: 'Ctrl+A' })).toBeVisible();

  await selectBlock(page, 'c2');
  const props = propertiesPanel(page);
  const field = props.locator('.ant-form-item').filter({ hasText: /^Keys/ });
  // In the text box too: a layer marks [TAB] and [CTRL+A].
  await expect(field.locator('[aria-hidden] span', { hasText: '[CTRL+A]' })).toBeVisible();

  // The palette opens inside the window.
  await field.getByRole('textbox').click();
  await page.keyboard.press('End');
  await field.getByRole('button', { name: 'Insert key' }).click();
  const palette = page.locator('.ant-popover:visible');
  await expect(palette.getByText('Function keys')).toBeVisible();
  const box = (await palette.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await palette.getByRole('button', { name: 'Enter', exact: true }).click();
  // A combination: Ctrl is checked; add Shift and the key S.
  await palette.getByRole('checkbox', { name: 'Shift' }).check();
  await pick(page, palette.getByRole('combobox', { name: 'Key' }), 'S');
  await palette.getByRole('button', { name: 'Ctrl+Shift+S' }).click();
  await expect(field.getByRole('textbox')).toHaveValue('Hello[TAB]x[CTRL+A][ENTER][CTRL+SHIFT+S]');
  // A click outside closes the palette.
  await field.getByRole('textbox').click();
  await expect(page.locator('.ant-popover:visible')).toHaveCount(0);

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toContain('Hello[TAB]x[CTRL+A][ENTER][CTRL+SHIFT+S]');
});

test('the task error handler and continue on error', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E errors ${stamp()}`, 'log --message:"step"');
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c1');
  const props = propertiesPanel(page);
  await props.getByRole('button', { name: /Optional settings/ }).click();
  await expect(props.getByText('On error', { exact: true })).toBeVisible();
  await pick(page, props.locator('.ant-form-item').filter({ hasText: 'On error' }).getByRole('combobox'), 'Continue with the next command');
  await expect(props.getByText('Save the error to')).toBeVisible();
  // A record variable: chosen among the record variables or typed as a new name.
  await props.locator('.ant-form-item').filter({ hasText: 'Save the error to' }).getByRole('combobox').first().fill('stepError');

  await addFromPalette(page, 'error handler', 'Task error handler');
  await expect(props.getByText('Task error handler', { exact: true }).first()).toBeVisible();
  await expect(props.getByText('Then', { exact: true })).toBeVisible();

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^log --message:step --onerror:continue --errorto:stepError$/m);
  expect(dsl).toMatch(/^onerror\b/m);
  expect(dsl).toMatch(/^endonerror$/m);
});

test('formula field and formula builder: insert a function, preview, apply', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E formula ${stamp()}`, ['set --name:status --type:string --value:approved', 'log --message:"Status"'].join('\n'));
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c2');
  const props = propertiesPanel(page);
  await props.getByRole('button', { name: 'Formula builder' }).first().click();
  const builder = page.getByRole('dialog', { name: 'Formula for Message' });
  // The plain text becomes ="Status"; start over.
  await builder.locator('.monaco-editor').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('=');
  await expect(builder.getByText('A value that starts with = is calculated when the command runs', { exact: false })).toBeVisible();
  await builder.getByPlaceholder('Search functions (e.g. round, date, upper)').fill('upper');
  await builder.getByRole('button', { name: /^upper\(/ }).first().click();
  // Type the argument where the cursor is.
  await page.keyboard.type('$status$');
  await expect(builder.getByText('"APPROVED"', { exact: true })).toBeVisible();
  await builder.getByRole('button', { name: 'Apply' }).click();
  await expect(builder).toHaveCount(0);
  await expect(props.getByText(/= "APPROVED" \(Text\)/)).toBeVisible();
  // One fx button for a field holding a formula: the one inside the field (the label's is hidden).
  await expect(props.locator('.ant-form-item').filter({ hasText: 'Message' }).first().getByRole('button', { name: 'Formula builder' })).toHaveCount(1);

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^log --message:"?=upper\(\$status\$\)"?$/m);
});

test('formula builder on plain text: the text is selected and a function takes it as its first value', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E formula text ${stamp()}`, 'log --message:"Status"');
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c1');
  const props = propertiesPanel(page);
  await props.getByRole('button', { name: 'Formula builder' }).first().click();
  const builder = page.getByRole('dialog', { name: 'Formula for Message' });
  await expect(builder.getByText("The field's current value is selected", { exact: false })).toBeVisible();
  // A text function wraps the text: =upper("Status"), no syntax error.
  await builder.getByPlaceholder('Search functions (e.g. round, date, upper)').fill('upper');
  await builder.getByRole('button', { name: /^upper\(/ }).first().click();
  await expect(builder.getByText('"STATUS"', { exact: true })).toBeVisible();
  await builder.getByRole('button', { name: 'Apply' }).click();
  await expect(builder).toHaveCount(0);

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^log --message:"?=upper\("+Status"+\)"?$/m);
});

test('delay switches units, object properties are a table, the human task form writes its DSL', async ({ adminPage: page }) => {
  const id = await taskFromDsl(
    token,
    `E2E panels ${stamp()}`,
    [
      'delay --seconds:5',
      'capture --action:click --dompath://input[@id="email"] --properties:{"match": {"tag": "input", "id": "email"}, "other": {"class": "a b"}}',
      'humantask --action:ask --title:"Check" --fields:"InvoiceNo" --output:review',
      'desktop --action:click --window:$w$ --by:name --target:Save',
    ].join('\n'),
  );
  await page.goto(`/tasks/${id}`);
  const props = propertiesPanel(page);

  // Delay: one duration with a unit.
  await selectBlock(page, 'c1');
  await expect(props.getByRole('spinbutton', { name: 'Duration' })).toHaveValue('5');
  await pick(page, props.getByRole('combobox', { name: 'Unit' }), 'Milliseconds');
  await props.getByRole('spinbutton', { name: 'Duration' }).fill('750');

  // Object properties: name and value on two lines, no operator to choose; checking one rewrites the selector.
  await selectBlock(page, 'c2');
  await expect(props.getByText('Object type')).toBeVisible();
  await expect(props.getByRole('combobox', { name: /^Operator of/ })).toHaveCount(0);
  await expect(props.getByText('2 of 3 checked')).toBeVisible();
  await expect(props.getByRole('textbox', { name: 'Value of HTML id' })).toHaveValue('email');
  await props.getByRole('checkbox', { name: 'Use HTML class' }).check();
  await expect(props.getByText('3 of 3 checked')).toBeVisible();
  // Web capture: Auto, HTML or UI Automation, chosen next to the Capture button.
  await expect(props.getByRole('combobox', { name: 'Technology' })).toBeVisible();
  await pick(page, props.getByRole('combobox', { name: 'Technology' }), 'HTML');

  // Human task: a choice field with options, required and read-only.
  await selectBlock(page, 'c3');
  await props.getByRole('checkbox', { name: 'Read-only' }).first().check();
  await props.getByRole('button', { name: /Add field/ }).click();
  await props.getByRole('textbox', { name: 'Field name' }).last().fill('Category');
  await pick(page, props.getByRole('combobox', { name: 'Field type' }).last(), 'Choice list');
  const options = props.getByRole('combobox', { name: 'Options of Category' });
  await options.click({ force: true });
  await options.pressSequentially('Office');
  await page.keyboard.press('Enter');
  await options.pressSequentially('Travel');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await props.getByRole('checkbox', { name: 'Required' }).last().check();

  // Desktop capture: the UI technology is chosen next to the Capture button, before capturing.
  await selectBlock(page, 'c4');
  await pick(page, props.getByRole('combobox', { name: 'Technology' }), 'UI Automation 2');

  const dsl = await savedDsl(page, token, id);
  expect(dsl).toMatch(/^delay --milliseconds:750$/m);
  expect(dsl).toMatch(/"class": ?"a b"/);
  expect(dsl).toMatch(/--fields:"InvoiceNo, Category:choice\(Office\|Travel\)"/);
  expect(dsl).toMatch(/--required:Category/);
  expect(dsl).toMatch(/--readonly:InvoiceNo/);
  expect(dsl).toMatch(/^desktop --action:click .*--technology:uia2/m);
  expect(dsl).toMatch(/^capture --action:click .*--technology:html/m);
});

test('mail asks for its account with vault and credential pickers', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E mail ${stamp()}`, 'log --message:"start"');
  await page.goto(`/tasks/${id}`);
  await selectBlock(page, 'c1');
  await addFromPalette(page, 'mail', 'Mail');
  const props = propertiesPanel(page);
  await pick(page, props.getByRole('combobox').first(), 'Send');
  // The account is optional (without --smtp the server's mail settings send it).
  await props.getByText(/^Optional settings/).click();
  await expect(fieldLabel(props, 'Vault')).toBeVisible();
  await expect(fieldLabel(props, 'Credential')).toBeVisible();
  await expect(props.getByText('Vault name')).toBeVisible();
  await expect(props.getByText('Choose the vault, or a credential variable')).toBeVisible();
});

test('the language switches to Turkish (also the command help) and back', async ({ adminPage: page }) => {
  const id = await taskFromDsl(token, `E2E dil ${stamp()}`, 'log --message:"merhaba"');
  await page.goto(`/tasks/${id}`);
  await page.getByRole('button', { name: /admin/ }).first().click();
  await page.getByRole('menuitem', { name: /Language/ }).hover();
  await page.getByRole('menuitem', { name: 'TÃ¼rkÃ§e' }).click();
  await expect(page.getByText('Ã–ZELLÄ°KLER').or(page.getByText('KOMUTLAR')).first()).toBeVisible();

  await selectBlock(page, 'c1');
  await propertiesPanel(page).getByRole('button', { name: /iÃ§in yardÄ±m$/ }).click();
  const help = page.getByRole('dialog').filter({ hasText: 'Bir gÃ¼nlÃ¼k kaydÄ± yazar.' });
  await expect(help).toBeVisible();
  await help.getByRole('button', { name: /Close|Kapat/ }).first().click();

  await page.getByRole('button', { name: /admin/ }).first().click();
  await page.getByRole('menuitem', { name: /Dil/ }).hover();
  await page.getByRole('menuitem', { name: 'English' }).click();
  await expect(page.getByText('PROPERTIES', { exact: true })).toBeVisible();
});
