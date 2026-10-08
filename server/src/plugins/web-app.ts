import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import fp from 'fastify-plugin';

/**
 * The built web app (client/dist) next to this repository's server, or WEB_ROOT when set (the
 * installer puts it elsewhere). Null when there is no build, e.g. in development with Vite.
 */
export function resolveWebRoot(configured: string | undefined): string | null {
  const root = configured ? resolve(configured) : fileURLToPath(new URL('../../../client/dist', import.meta.url));
  return existsSync(join(root, 'index.html')) ? root : null;
}

/** Paths that belong to the API or Socket.io, never to the web app. */
export function isApiPath(url: string): boolean {
  return url === '/api' || url.startsWith('/api/') || url.startsWith('/socket.io');
}

/**
 * A page of the web app (/tasks/12), as opposed to the API or a file (/assets/app.js): a
 * missing file must stay a 404, not turn into index.html the browser tries to run as script.
 */
export function isPagePath(url: string): boolean {
  const path = url.split('?')[0]!;
  return !isApiPath(path) && !/\.[A-Za-z0-9]+$/.test(path);
}

/**
 * Serves the web app from the API server, so one port (and one Windows service) serves
 * everything. Vite puts content-hashed files under /assets: they are cached for a year;
 * index.html is revalidated so a new version shows up after an update. Unknown page paths are
 * answered with index.html by the not-found handler (see error-handler.ts).
 */
export const webAppPlugin = fp<{ root: string }>(
  async (app, { root }) => {
    await app.register(fastifyStatic, {
      root,
      prefix: '/',
      index: 'index.html',
      // One route per built file instead of a catch-all GET /*: a catch-all would also "match"
      // unknown /api paths, which then answer 401 instead of the API's JSON 404.
      wildcard: false,
      setHeaders: (response, path) => {
        const immutable = path.replace(/\\/g, '/').includes('/assets/');
        response.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    // Installers uploaded while the server runs (PUT /api/admin/agents/installer) have no route of
    // their own yet, so downloads are served by name here.
    app.get<{ Params: { file: string } }>('/downloads/:file', { config: { public: true } }, async (request, reply) => {
      const { file } = request.params;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file)) return reply.status(404).type('text/plain').send('Not found');
      return reply.header('cache-control', 'no-cache').sendFile(`downloads/${file}`);
    });
    // Chrome/Edge poll this for the Botream extension the agent installer adds to their policies.
    app.get('/extension/update.xml', { config: { public: true } }, async (request, reply) => {
      const extension = await readExtensionInfo(root);
      if (!extension) return reply.status(404).type('text/plain').send('No extension package on this server');
      const origin = `${request.protocol}://${request.headers.host ?? 'localhost'}`;
      return reply.header('cache-control', 'no-cache').type('application/xml').send(updateManifest(extension, origin));
    });
    app.log.info({ root }, 'Serving the web app');
  },
  { name: 'web-app' },
);

export interface ExtensionInfo {
  id: string;
  version: string;
  file: string;
}

/** `<web root>/extension/extension.json`, written by installer/scripts/pack-extension.mjs. */
export async function readExtensionInfo(root: string): Promise<ExtensionInfo | null> {
  try {
    const info = JSON.parse(await readFile(join(root, 'extension', 'extension.json'), 'utf8')) as Partial<ExtensionInfo>;
    const valid = /^[a-p]{32}$/.test(info.id ?? '') && /^\d+(\.\d+){0,3}$/.test(info.version ?? '') && /^[\w.-]+\.crx$/.test(info.file ?? '');
    return valid ? (info as ExtensionInfo) : null;
  } catch {
    return null;
  }
}

/** Chrome's update manifest (gupdate) pointing at the CRX on this server. */
export function updateManifest(extension: ExtensionInfo, origin: string): string {
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/'/g, '&apos;').replace(/</g, '&lt;');
  const codebase = `${origin}/extension/${encodeURIComponent(extension.file)}`;
  return [
    "<?xml version='1.0' encoding='UTF-8'?>",
    "<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>",
    `  <app appid='${extension.id}'>`,
    `    <updatecheck codebase='${escape(codebase)}' version='${extension.version}' />`,
    '  </app>',
    '</gupdate>',
    '',
  ].join('\n');
}
