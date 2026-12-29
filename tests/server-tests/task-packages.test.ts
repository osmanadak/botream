import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readTaskPackage, writeTaskPackage, type Command, type FolderDto, type TaskDetailDto, type TaskImportResult } from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let dev: string;
let admin: string;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  dev = (await login(app, 'developer')).body.accessToken;
  admin = (await login(app, 'admin')).body.accessToken;
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, as: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
}

async function folder(name: string, parentFolderId: number | null = null): Promise<FolderDto> {
  return (await call('POST', '/api/folders', dev, { name, parentFolderId })).json<FolderDto>();
}

/** A task created, saved and pushed by the developer. */
async function publicTask(name: string, commands: Command[], folderId: number | null = null): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', dev, { name, folderId })).json<TaskDetailDto>();
  expect((await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands })).statusCode).toBe(200);
  return (await call('POST', `/api/tasks/${task.id}/push`, dev, {})).json<TaskDetailDto>();
}

const runtask = (name: string): Command => ({ id: 'r1', type: 'runtask', params: { name } });
const log = (message: string): Command => ({ id: 'l1', type: 'log', params: { message } });

function importPackage(bytes: Uint8Array, as: string, query = '') {
  return app.inject({
    method: 'POST',
    url: `/api/tasks/import${query}`,
    headers: { ...bearer(as), 'content-type': 'application/zip' },
    payload: Buffer.from(bytes),
  });
}

describe('task packages', () => {
  it('exports a task with the tasks it calls, as package paths', async () => {
    const finance = await folder('Finance');
    await publicTask('Login', [log('in')], finance.id);
    const main = await publicTask('Main', [runtask('Login'), log('done')]);

    const response = await call('GET', `/api/tasks/export?taskIds=${main.id}`, dev);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/zip');
    expect(response.headers['content-disposition']).toMatch(/^attachment; filename="botream-tasks-\d{4}-\d{2}-\d{2}\.zip"$/);
    const pkg = readTaskPackage(new Uint8Array(response.rawPayload));
    expect(pkg.tasks.map((task) => `${task.folder}/${task.name}`).sort()).toEqual(['/Main', 'Finance/Login']);
    expect(pkg.tasks.find((task) => task.name === 'Main')!.dslText).toContain('runtask --name:Finance/Login');

    // Without dependencies only the task itself.
    const alone = readTaskPackage(new Uint8Array((await call('GET', `/api/tasks/export?taskIds=${main.id}&dependencies=false`, dev)).rawPayload));
    expect(alone.tasks.map((task) => task.name)).toEqual(['Main']);
    expect(await app.prisma.auditLog.count({ where: { action: 'TASK_EXPORT' } })).toBe(2);
  });

  it('exports folders with their subfolders', async () => {
    const finance = await folder('Finance');
    const invoices = await folder('Invoices', finance.id);
    await publicTask('Book', [log('b')], invoices.id);
    await publicTask('Close', [log('c')], finance.id);
    await publicTask('Other', [log('o')]);
    const pkg = readTaskPackage(new Uint8Array((await call('GET', `/api/tasks/export?folderIds=${finance.id}`, dev)).rawPayload));
    expect(pkg.tasks.map((task) => `${task.folder}/${task.name}`).sort()).toEqual(['Finance/Close', 'Finance/Invoices/Book']);
  });

  it('imports a package into the local workspace under a folder, and links the calls', async () => {
    const target = await folder('Migrated');
    const bytes = writeTaskPackage({
      source: 'test',
      tasks: [
        { folder: '', name: 'Main', description: 'Entry', dslText: 'runtask --name:Sub/Child\nruntask --name:Elsewhere\n' },
        { folder: 'Sub', name: 'Child', description: null, dslText: 'log --message:child\n' },
      ],
    });
    const response = await importPackage(bytes, dev, `?folderId=${target.id}`);
    expect(response.statusCode).toBe(200);
    const result = response.json<TaskImportResult>();
    expect(result.imported.map((task) => task.path).sort()).toEqual(['Migrated/Main', 'Migrated/Sub/Child']);
    expect(result.unresolved).toEqual([{ path: 'Migrated/Main', reference: 'Elsewhere' }]);

    const main = (await call('GET', `/api/tasks/${result.imported.find((task) => task.path === 'Migrated/Main')!.taskId}`, dev)).json<TaskDetailDto>();
    expect(main).toMatchObject({ workspace: 'local', versionNumber: null, description: 'Entry', local: { kind: 'pull', modified: true } });
    expect(main.commands[0]!.params.name).toBe('Migrated/Sub/Child');
    expect(main.commands[1]!.params.name).toBe('Elsewhere');
    // Not public, so others do not see it.
    expect((await call('GET', `/api/tasks/${main.id}`, admin)).statusCode).toBe(404);
    expect(await app.prisma.auditLog.count({ where: { action: 'TASK_IMPORT' } })).toBe(1);
  });

  it('renames or skips a task whose name is taken, and refuses tasks with errors', async () => {
    await publicTask('Main', [log('old')]);
    const bytes = writeTaskPackage({
      source: 'test',
      tasks: [
        { folder: '', name: 'Main', description: null, dslText: 'log --message:new\n' },
        { folder: '', name: 'Broken', description: null, dslText: 'if --condition:$x$ > 1\nlog --message:never closed\n' },
      ],
    });
    const renamed = (await importPackage(bytes, dev)).json<TaskImportResult>();
    expect(renamed.imported).toEqual([expect.objectContaining({ path: '/Main (2)', renamedFrom: 'Main' })]);
    expect(renamed.failed).toEqual([{ path: '/Broken', errors: [expect.stringMatching(/^Line \d+: /)] }]);

    const skipped = (await importPackage(bytes, dev, '?conflict=skip')).json<TaskImportResult>();
    expect(skipped.imported).toEqual([]);
    expect(skipped.skipped).toEqual([{ path: '/Main', reason: "A task named 'Main' already exists in the top level" }]);
  });

  it('round-trips an export through an import', async () => {
    const finance = await folder('Finance');
    await publicTask('Login', [log('in')], finance.id);
    const main = await publicTask('Main', [runtask('Login')]);
    const exported = new Uint8Array((await call('GET', `/api/tasks/export?taskIds=${main.id}`, dev)).rawPayload);
    const target = await folder('Copy');
    const result = (await importPackage(exported, dev, `?folderId=${target.id}`)).json<TaskImportResult>();
    expect(result.imported.map((task) => task.path).sort()).toEqual(['Copy/Finance/Login', 'Copy/Main']);
    const copy = (await call('GET', `/api/tasks/${result.imported.find((task) => task.path === 'Copy/Main')!.taskId}`, dev)).json<TaskDetailDto>();
    expect(copy.commands[0]!.params.name).toBe('Copy/Finance/Login');
  });

  it('rejects files that are not task packages', async () => {
    const response = await importPackage(new TextEncoder().encode('not a zip'), dev);
    expect(response.statusCode).toBe(400);
    expect(response.json<{ message: string }>().message).toBe('The file is not a ZIP package');
  });
});
