import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { dbTask, expect, signIn, test, tokenFor } from '../support/fixtures';
import { propertiesPanel, selectBlock, taskFromDsl } from '../support/editor';

/**
 * The documentation's pictures of the web app (`pnpm docs:shots`), in English and Turkish. The
 * values a real installation would show (keys, agents, the server address) are stubbed, so the
 * pictures stay the same from run to run.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const IMAGES = path.join(ROOT, 'website/docs-src/images');
const LANGUAGES = ['en', 'tr'] as const;
type Language = (typeof LANGUAGES)[number];

const SERVER_ADDRESS = 'http://rpa-server:3000';
const REGISTRATION_TOKEN = 'a3F9kQ2mZx7LwP4tR8vB1nC6yH0sJ5dE';
const ENCRYPTION_KEY = 'q8Vt3LmR0xZ7pN2wK5yB9cF4hJ6sD1gA3eU8iO0rT2M=';

const file = (language: Language, name: string) => path.join(IMAGES, ...(language === 'tr' ? ['tr'] : []), `${name}.png`);

async function useLanguage(page: Page, language: Language): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem('botream.language', value), language);
}

/** Waits until an element stops moving and changing (an opening animation, a panel filling in). */
async function settled(target: Locator): Promise<void> {
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify([await target.boundingBox(), await target.evaluate((element) => element.innerHTML)]);
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

/** A screenshot of an element with some room around it; the element itself must fit the viewport. */
async function shoot(page: Page, target: Locator, to: string, margin = 16): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error(`Nothing to photograph for ${to}`);
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
  if (box.x < 0 || box.y < 0 || box.x + box.width > viewport.width || box.y + box.height > viewport.height) {
    throw new Error(`${path.basename(to)}: the element (${Math.round(box.width)}×${Math.round(box.height)}) does not fit the ${viewport.width}×${viewport.height} viewport; make the viewport larger`);
  }
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  const right = Math.min(viewport.width, box.x + box.width + margin);
  const bottom = Math.min(viewport.height, box.y + box.height + margin);
  await page.screenshot({ path: to, clip: { x, y, width: right - x, height: bottom - y }, animations: 'disabled', caret: 'hide' });
}

/** Replaces text in the page (addresses that only make sense on the test machine). */
async function replaceText(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    ([needle, replacement]) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeValue?.includes(needle)) node.nodeValue = node.nodeValue.split(needle).join(replacement);
      }
    },
    [from, to] as const,
  );
}

for (const language of LANGUAGES) {
  test.describe(`docs pictures (${language})`, () => {
    test('first-run setup', async ({ page }) => {
      await useLanguage(page, language);
      await page.setViewportSize({ width: 1100, height: 1000 });
      await page.route('**/api/setup/status', (route) =>
        route.fulfill({ json: { setupRequired: true, fromThisMachine: true, preparedDatabase: { host: 'localhost', port: 1433, database: 'Botream', username: 'botream' } } }),
      );
      await page.route('**/api/setup/test-prepared-database', (route) =>
        route.fulfill({ json: { ok: true, message: null, serverVersion: '16.0.1000.6', databaseExists: false, hasTask1Data: false, userCount: 0 } }),
      );
      await page.route('**/api/setup/complete', (route) =>
        route.fulfill({ json: { agentRegistrationToken: REGISTRATION_TOKEN, encryptionKey: ENCRYPTION_KEY, configPath: 'C:\\ProgramData\\Botream\\Server\\server.json' } }),
      );
      await page.goto('/');
      const wizard = page.locator('div[class*="max-w-[560px]"]');
      await expect(wizard.locator('.ant-alert-success')).toBeVisible();
      await shoot(page, wizard, file(language, 'setup-database'));

      await wizard.locator('button.ant-btn-primary:visible').click();
      const admin = wizard.locator('form#admin');
      await admin.locator('#admin_email').fill('admin@company.com');
      await admin.locator('#admin_password').fill('Rpa-Admin-2026');
      await admin.locator('#admin_confirm').fill('Rpa-Admin-2026');
      await shoot(page, wizard, file(language, 'setup-administrator'));

      await wizard.locator('button.ant-btn-primary:visible').click();
      await expect(wizard.locator('.ant-result-success')).toBeVisible();
      await shoot(page, wizard, file(language, 'setup-done'));
    });

    test('extension popup', async ({ page }) => {
      // The built popup (pnpm docs:shots builds it first), served as it is, with the extension API stubbed.
      const dist = path.join(ROOT, 'extension/dist');
      await page.route('http://extension.botream.test/**', (route) => {
        const name = new URL(route.request().url()).pathname.slice(1) || 'popup.html';
        return route.fulfill({ path: path.join(dist, name) });
      });
      for (const [state, status] of [
        ['connected', { agentConnected: true, capturing: false }],
        ['not-running', { agentConnected: false, capturing: false }],
      ] as const) {
        await page.addInitScript(
          ([value, ui]) => {
            const host = window as unknown as { chrome?: Record<string, unknown> };
            host.chrome = { ...(host.chrome ?? {}), runtime: { sendMessage: async () => value }, i18n: { getUILanguage: () => ui } };
          },
          [status, language] as const,
        );
        await page.setViewportSize({ width: 300, height: 400 });
        await page.goto('http://extension.botream.test/popup.html');
        await expect(page.locator('#dot')).toHaveClass(new RegExp(status.agentConnected ? 'ok' : 'bad'));
        await shoot(page, page.locator('body'), file(language, `extension-${state}`), 0);
      }
    });

    test('agents page and the install dialog', async ({ page }) => {
      await signIn(page, 'admin');
      await page.evaluate((value) => localStorage.setItem('botream.language', value), language);
      const now = Date.now();
      const agent = (id: number, name: string, extra: object) => ({
        id,
        name,
        machineName: name,
        ipAddress: `10.0.0.${20 + id}`,
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '0.1.14',
        status: 'Online',
        lastHeartbeatAt: new Date(now - 5_000).toISOString(),
        approvalStatus: 'Approved',
        currentExecution: null,
        canWake: true,
        mode: 'robot',
        owner: null,
        allowCapture: false,
        identity: 'secured',
        machineKeyHint: `…${(4000 + id * 137).toString(16)}`,
        isActive: true,
        groups: [],
        executionCount: 0,
        createdAt: new Date(now - id * 86_400_000).toISOString(),
        ...extra,
      });
      await page.route('**/api/admin/agents', (route) =>
        route.fulfill({
          json: [
            agent(1, 'ROBOT-01', { groups: [{ id: 1, name: 'Finance robots' }], executionCount: 1824 }),
            agent(2, 'ROBOT-02', {
              status: 'Busy',
              groups: [{ id: 1, name: 'Finance robots' }],
              executionCount: 1311,
              currentExecution: { id: 'e1', taskName: 'Book supplier invoices', startedAt: new Date(now - 140_000).toISOString() },
            }),
            agent(3, 'DEV-LAPTOP', { mode: 'workstation', owner: { id: 1, username: 'admin' }, executionCount: 96, canWake: false }),
            agent(4, 'ROBOT-03', { approvalStatus: 'Pending', createdAt: new Date(now - 600_000).toISOString() }),
          ],
        }),
      );
      await page.route('**/api/admin/agents/installer', (route) =>
        route.fulfill({ json: { installer: { fileName: 'Botream-Agent-0.1.14.msi', version: '0.1.14', url: '/downloads/Botream-Agent-0.1.14.msi', sizeBytes: 234_099_148 } } }),
      );
      await page.route('**/api/admin/agents/registration-token', (route) => route.fulfill({ json: { token: REGISTRATION_TOKEN } }));
      // A licensed server: no trial or expiry banner, whatever the test database's license is.
      await page.route('**/api/license/status', (route) => route.fulfill({ json: { status: 'valid', expiresAt: '2027-12-31', daysLeft: 400 } }));

      await page.goto('/admin/agents');
      const table = page.locator('.ant-table').first();
      await expect(table.getByText('ROBOT-03', { exact: true })).toBeVisible();
      await page.setViewportSize({ width: 1680, height: 820 });
      await page.mouse.move(0, 0);
      await page.screenshot({ path: file(language, 'agents-list'), animations: 'disabled', caret: 'hide' });

      await page.locator('button:has(.anticon-cloud-download)').click();
      const dialog = page.locator('.ant-modal-content');
      await dialog.locator('button:has(.anticon-key)').click();
      await expect(dialog.getByText(REGISTRATION_TOKEN).first()).toBeVisible();
      // Let the dialog's opening animation finish, so its box is where the picture is taken.
      await settled(dialog);
      await replaceText(page, new URL(page.url()).origin, SERVER_ADDRESS);
      await dialog.locator('.ant-alert-warning').evaluate((element) => element.remove());
      await shoot(page, dialog, file(language, 'agents-install'), 0);
    });
  });
}

/** The editor picture on the landing page (English). */
test('landing page editor', async ({ page }) => {
  const token = await tokenFor('admin');
  const id = await taskFromDsl(
    token,
    `Supplier invoices ${Date.now() % 100000}`,
    [
      `comment --text:"Book this month's supplier invoices into the ERP"`,
      'input --name:month --type:string --default:2026-10 --required:false',
      'set --name:booked --type:number --value:0',
      'excel --action:open --file:"C:\\Invoices\\$month$.xlsx" --session:Invoices',
      'browser --action:open --url:"https://erp.example.com/login" --output:erp',
      `capture --action:settext --dompath:"#username" --value:"robot" --browser:$erp$`,
      `capture --action:click --dompath:"//button[.='Sign in']" --browser:$erp$`,
      'loop --type:excelrows --session:Invoices --variable:row',
      `    if --condition:$row.Status$="Open"`,
      '        capture --action:settext --dompath:"#invoice-no" --value:$row.No$ --browser:$erp$',
      '        capture --action:settext --dompath:"#amount" --value:$row.Amount$ --browser:$erp$',
      '        capture --action:click --dompath:"#save" --browser:$erp$',
      '        variable --action:increment --name:booked --by:1',
      '    endif',
      'endloop',
    ].join('\n'),
  );
  try {
    await signIn(page, 'admin');
    await page.goto(`/tasks/${id}`);
    await selectBlock(page, 'c11');
    await expect(page.locator('[data-row-id="c11"]').first()).toBeVisible();
    // The properties panel follows the selection; let it settle before the picture.
    await settled(propertiesPanel(page));
    const editor = await page.locator('[data-panel]').nth(1).boundingBox();
    const properties = await propertiesPanel(page).boundingBox();
    if (!editor || !properties) throw new Error('The editor panels are not visible');
    await page.screenshot({
      path: path.join(ROOT, 'website/assets/app-editor-crop.png'),
      clip: { x: editor.x, y: editor.y, width: properties.x + properties.width - editor.x, height: Math.min(editor.height, 740) },
      animations: 'disabled',
      caret: 'hide',
    });
  } finally {
    // The picture's task is not left behind in the shared E2E database. A failed clean-up only
    // warns, so it never hides the error of the test itself.
    try {
      dbTask('delete-task', id);
    } catch (error) {
      console.warn(`Could not delete the picture's task ${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
});
