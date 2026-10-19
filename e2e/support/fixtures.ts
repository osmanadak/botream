import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';

/** Password of the users the seed creates (same as the server tests). */
export const PASSWORD = 'Passw0rd-Test';

/** The browser tests' API (start-api.ts). */
export const API = 'http://localhost:3200';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../server');

export async function signIn(page: Page, username: string, password = PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Calls the API; 204 answers return undefined. */
export async function api<T>(method: string, url: string, token: string | null, body?: object): Promise<T> {
  const response = await fetch(`${API}${url}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** The status code of an API call (for refusals). */
export async function apiStatus(method: string, url: string, token: string | null, body?: object): Promise<number> {
  const response = await fetch(`${API}${url}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.status;
}

/** An access token for a user. */
export async function tokenFor(username: string, password = PASSWORD): Promise<string> {
  const { accessToken } = await api<{ accessToken: string }>('POST', '/api/auth/login', null, { username, password });
  return accessToken;
}

/** Runs one of the database tasks of db-task.ts (changes the UI cannot make). */
export function dbTask(name: 'expire-trial' | 'fresh-trial'): void;
export function dbTask(name: 'delete-task', taskId: number): void;
export function dbTask(name: string, ...args: (string | number)[]): void {
  execFileSync('npx', ['tsx', '--conditions=@task1/source', '../e2e/support/db-task.ts', name, ...args.map(String)], { cwd: SERVER_DIR, stdio: 'inherit', shell: true });
}

/** A page already signed in as the admin. */
export const test = base.extend<{ adminPage: Page }>({
  adminPage: async ({ page }, use) => {
    await signIn(page, 'admin');
    await use(page);
  },
});

export { expect };
