import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let webRoot: string;

beforeAll(async () => {
  webRoot = mkdtempSync(join(tmpdir(), 'task1-web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Botream</title><div id="root"></div>');
  writeFileSync(join(webRoot, 'assets', 'app-3f2a.js'), 'console.log("app")');
  mkdirSync(join(webRoot, 'extension'));
  writeFileSync(join(webRoot, 'extension', 'extension.json'), JSON.stringify({ id: 'knkljfdmgidmlglompdlhdadajkonodp', version: '0.2.0', file: 'botream-extension-0.2.0.crx' }));
  writeFileSync(join(webRoot, 'extension', 'botream-extension-0.2.0.crx'), 'Cr24');
  mkdirSync(join(webRoot, 'downloads'));
  writeFileSync(join(webRoot, 'downloads', 'Botream-Agent-0.3.0.msi'), 'abc');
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

  it('serves the browser extension and its update manifest for Chrome/Edge policies', async () => {
    const manifest = await app.inject({ method: 'GET', url: '/extension/update.xml', headers: { host: 'rpa-server:3000' } });
    expect(manifest.statusCode).toBe(200);
    expect(manifest.headers['content-type']).toContain('application/xml');
    expect(manifest.body).toContain("<app appid='knkljfdmgidmlglompdlhdadajkonodp'>");
    expect(manifest.body).toContain("codebase='http://rpa-server:3000/extension/botream-extension-0.2.0.crx' version='0.2.0'");
    expect((await get('/extension/botream-extension-0.2.0.crx')).body).toBe('Cr24');
  });

  it('offers the agent installer in downloads to self-updating agents, with its SHA-256', async () => {
    const update = await get('/api/agents/update');
    expect(update.json()).toEqual({
      autoUpdate: true,
      installer: {
        fileName: 'Botream-Agent-0.3.0.msi',
        version: '0.3.0',
        url: '/downloads/Botream-Agent-0.3.0.msi',
        sizeBytes: 3,
        sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      },
    });
    expect((await get('/downloads/Botream-Agent-0.3.0.msi')).body).toBe('abc');
  });

  it('lets an administrator upload a newer installer, which agents then update to', async () => {
    await resetData(app);
    const admin = (await login(app, 'admin')).body.accessToken;
    const msi = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(2048, 1)]);
    const upload = (fileName: string, body: Buffer, token = admin) =>
      app.inject({ method: 'PUT', url: `/api/admin/agents/installer?fileName=${fileName}`, headers: { ...bearer(token), 'content-type': 'application/octet-stream' }, payload: body });

    const uploaded = await upload('Botream-Agent-0.4.0.msi', msi);
    expect(uploaded.statusCode).toBe(200);
    expect(uploaded.json()).toMatchObject({ installer: { fileName: 'Botream-Agent-0.4.0.msi', version: '0.4.0', sizeBytes: msi.length } });
    expect((await get('/api/agents/update')).json()).toMatchObject({ installer: { version: '0.4.0' } });
    const download = await get('/downloads/Botream-Agent-0.4.0.msi');
    expect([download.statusCode, download.rawPayload.length, download.headers['content-type']]).toEqual([200, msi.length, download.headers['content-type']]);
    expect(download.rawPayload.equals(msi)).toBe(true);

    expect((await upload('setup.msi', msi)).json().message).toContain('must be named');
    expect((await upload('Botream-Agent-0.5.0.msi', Buffer.alloc(4096, 7))).json().message).toContain('not a Windows Installer package');
    const developer = (await login(app, 'developer')).body.accessToken;
    expect((await upload('Botream-Agent-0.5.0.msi', msi, developer)).statusCode).toBe(403);
  });
});
