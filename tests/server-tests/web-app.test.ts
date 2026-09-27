import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from './setup/helpers.js';

let app: FastifyInstance;
let webRoot: string;

beforeAll(async () => {
  webRoot = mkdtempSync(join(tmpdir(), 'task1-web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Task1</title><div id="root"></div>');
  writeFileSync(join(webRoot, 'assets', 'app-3f2a.js'), 'console.log("app")');
  app = await createTestApp({ realtime: false, scheduler: false }, { WEB_ROOT: webRoot });
});

afterAll(async () => {
  await app.close();
  rmSync(webRoot, { recursive: true, force: true });
});

const get = (url: string) => app.inject({ method: 'GET', url });

describe('web app on the API port', () => {
  it('serves index.html and hashed assets with the right caching', async () => {
    const index = await get('/');
    expect(index.statusCode).toBe(200);
    expect(index.body).toContain('<div id="root">');
    expect(index.headers['cache-control']).toBe('no-cache');

    const asset = await get('/assets/app-3f2a.js');
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('answers page paths with index.html so the web app can route them', async () => {
    for (const url of ['/tasks/12', '/admin/settings', '/login?next=%2Ftasks']) {
      const page = await get(url);
      expect(page.statusCode, url).toBe(200);
      expect(page.body).toContain('<div id="root">');
    }
  });

  it('keeps JSON errors for the API and 404 for missing files under /assets', async () => {
    const api = await get('/api/no-such-route');
    expect(api.statusCode).toBe(404);
    expect(api.json()).toMatchObject({ code: 'NOT_FOUND' });
    const publicApi = await app.inject({ method: 'GET', url: '/api/system/health' });
    expect(publicApi.headers['content-type']).toContain('application/json');

    const unknownApi = await app.inject({ method: 'POST', url: '/tasks/12' });
    expect(unknownApi.statusCode).toBe(404);
    expect(unknownApi.json()).toMatchObject({ code: 'NOT_FOUND' });

    // A missing script must not come back as index.html.
    const missingAsset = await get('/assets/old-1a2b.js');
    expect(missingAsset.statusCode).toBe(404);
    expect(missingAsset.body).not.toContain('<div id="root">');
  });
});
