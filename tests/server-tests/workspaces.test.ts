import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Command, FolderDto, TaskDependencyDto, TaskDetailDto, TaskSummaryDto } from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
/** Two people working on tasks: a developer and an admin. */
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

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, as: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
}

const log = (message: string): Command[] => [{ id: 'c1', type: 'log', params: { message } }];

/** A task created, saved and pushed by `as`; it ends up public and not pulled. */
async function publicTask(name: string, commands: Command[] = log('v1'), as = dev): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', as, { name })).json<TaskDetailDto>();
  expect((await call('PUT', `/api/tasks/${task.id}/draft`, as, { commands })).statusCode).toBe(200);
  const pushed = await call('POST', `/api/tasks/${task.id}/push`, as, {});
  expect(pushed.statusCode).toBe(200);
  return pushed.json<TaskDetailDto>();
}

const list = async (workspace: 'public' | 'local', as: string) =>
  (await call('GET', `/api/tasks?workspace=${workspace}`, as)).json<TaskSummaryDto[]>().map((task) => task.name);

describe('local and public workspaces', () => {
  it('starts new tasks in the creator\'s local workspace, invisible to others until pushed', async () => {
    const task = (await call('POST', '/api/tasks', dev, { name: 'Draft' })).json<TaskDetailDto>();
    expect(task).toMatchObject({ workspace: 'local', versionNumber: null, pulledBy: 'developer', local: { kind: 'pull', baseVersionNumber: null, modified: true } });
    expect(await list('local', dev)).toEqual(['Draft']);
    expect(await list('public', dev)).toEqual([]);
    expect(await list('public', admin)).toEqual([]);
    expect((await call('GET', `/api/tasks/${task.id}`, admin)).statusCode).toBe(404);

    // Saving changes only the local copy.
    await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: log('hello') });
    expect(await app.prisma.taskVersion.count({ where: { taskId: task.id } })).toBe(0);

    const pushed = (await call('POST', `/api/tasks/${task.id}/push`, dev, { notes: 'First' })).json<TaskDetailDto>();
    expect(pushed).toMatchObject({ workspace: 'public', versionNumber: 1, pulledBy: null, local: null });
    expect(pushed.commands[0]?.params.message).toBe('hello');
    expect(await list('local', dev)).toEqual([]);
    expect(await list('public', admin)).toEqual(['Draft']);
  });

  it('locks a pulled task: nobody else can pull, push or delete it', async () => {
    const task = await publicTask('Invoices');
    const pulled = await call('POST', `/api/tasks/${task.id}/pull`, dev, {});
    expect(pulled.json<TaskDetailDto>()).toMatchObject({ workspace: 'local', pulledBy: 'developer', local: { kind: 'pull', baseVersionNumber: 1, modified: false } });

    const second = await call('POST', `/api/tasks/${task.id}/pull`, admin, {});
    expect(second.statusCode).toBe(409);
    expect(second.json<{ message: string }>().message).toBe("'Invoices' is pulled by developer");
    expect((await call('PUT', `/api/tasks/${task.id}/draft`, admin, { commands: log('x') })).statusCode).toBe(409);
    expect((await call('POST', `/api/tasks/${task.id}/versions`, admin, { commands: log('x'), baseVersionNumber: 1 })).statusCode).toBe(409);
    expect((await call('DELETE', `/api/tasks/${task.id}`, admin)).statusCode).toBe(409);
    // Others still see the public version.
    expect((await call('GET', `/api/tasks/${task.id}`, admin)).json<TaskDetailDto>()).toMatchObject({ workspace: 'public', pulledBy: 'developer' });
  });

  it('pushes only changes, as the next version, and can keep the task pulled', async () => {
    const task = await publicTask('Report');
    await call('POST', `/api/tasks/${task.id}/pull`, dev, {});
    expect((await call('POST', `/api/tasks/${task.id}/push`, dev, {})).statusCode).toBe(400);

    const saved = (await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: log('v2') })).json<TaskDetailDto>();
    expect(saved.local?.modified).toBe(true);
    const pushed = (await call('POST', `/api/tasks/${task.id}/push`, dev, { keepPulled: true })).json<TaskDetailDto>();
    expect(pushed).toMatchObject({ workspace: 'local', versionNumber: 2, pulledBy: 'developer', local: { kind: 'pull', baseVersionNumber: 2, modified: false } });
    // Saving the same commands as the pushed version is not a change.
    expect((await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: log('v2') })).json<TaskDetailDto>().local?.modified).toBe(false);
  });

  it('cancels a pull: local changes are discarded, the task unlocked; a task never pushed is removed', async () => {
    const task = await publicTask('Payroll');
    await call('POST', `/api/tasks/${task.id}/pull`, dev, {});
    await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: log('changed') });
    expect((await call('POST', `/api/tasks/${task.id}/cancel-pull`, dev)).statusCode).toBe(204);
    const after = (await call('GET', `/api/tasks/${task.id}`, dev)).json<TaskDetailDto>();
    expect(after).toMatchObject({ workspace: 'public', pulledBy: null, local: null });
    expect(after.commands[0]?.params.message).toBe('v1');
    expect((await call('POST', `/api/tasks/${task.id}/pull`, admin, {})).statusCode).toBe(200);

    const draft = (await call('POST', '/api/tasks', dev, { name: 'Scratch' })).json<TaskDetailDto>();
    expect((await call('POST', `/api/tasks/${draft.id}/cancel-pull`, dev)).statusCode).toBe(204);
    expect(await app.prisma.task.count({ where: { id: draft.id } })).toBe(0);
  });

  it('clones a public version read-only; a later pull turns the clone into the editable copy', async () => {
    const task = await publicTask('Lookup');
    await call('POST', `/api/tasks/${task.id}/pull`, admin, {});
    // Pulled by someone else: still clonable.
    const cloned = (await call('POST', `/api/tasks/${task.id}/clone`, dev)).json<TaskDetailDto>();
    expect(cloned).toMatchObject({ workspace: 'local', local: { kind: 'clone', baseVersionNumber: 1 } });
    expect((await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: log('x') })).statusCode).toBe(409);
    expect(await list('local', dev)).toEqual(['Lookup']);

    await call('POST', `/api/tasks/${task.id}/cancel-pull`, admin);
    const pulled = (await call('POST', `/api/tasks/${task.id}/pull`, dev, {})).json<TaskDetailDto>();
    expect(pulled.local?.kind).toBe('pull');
    expect((await call('POST', `/api/tasks/${task.id}/clone`, dev)).statusCode).toBe(409);

    await call('POST', `/api/tasks/${task.id}/cancel-pull`, dev);
    await call('POST', `/api/tasks/${task.id}/clone`, dev);
    expect((await call('DELETE', `/api/tasks/${task.id}/clone`, dev)).statusCode).toBe(204);
    expect(await list('local', dev)).toEqual([]);
  });

  it('lists runtask dependencies and pulls or clones them with the task, all or nothing', async () => {
    const leaf = await publicTask('Leaf');
    const middle = await publicTask('Middle', [{ id: 'r1', type: 'runtask', params: { name: 'Leaf' } }]);
    const root = await publicTask('Root', [
      { id: 'r1', type: 'runtask', params: { name: 'Middle' } },
      { id: 'r2', type: 'runtask', params: { name: '$dynamic$' } },
    ]);

    const dependencies = (await call('GET', `/api/tasks/${root.id}/dependencies`, dev)).json<TaskDependencyDto[]>();
    expect(dependencies.map((dependency) => [dependency.name, dependency.direct])).toEqual([
      ['Middle', true],
      ['Leaf', false],
    ]);

    // Leaf is pulled by the admin: pulling it fails the whole request.
    await call('POST', `/api/tasks/${leaf.id}/pull`, admin, {});
    const refused = await call('POST', `/api/tasks/${root.id}/pull`, dev, { dependencies: [{ taskId: middle.id, mode: 'pull' }, { taskId: leaf.id, mode: 'pull' }] });
    expect(refused.statusCode).toBe(409);
    expect((await call('GET', `/api/tasks/${root.id}`, dev)).json<TaskDetailDto>().pulledBy).toBeNull();
    expect((await call('GET', `/api/tasks/${middle.id}`, dev)).json<TaskDetailDto>().pulledBy).toBeNull();

    const pulled = await call('POST', `/api/tasks/${root.id}/pull`, dev, { dependencies: [{ taskId: middle.id, mode: 'pull' }, { taskId: leaf.id, mode: 'clone' }] });
    expect(pulled.statusCode).toBe(200);
    const local = (await call('GET', '/api/tasks?workspace=local', dev)).json<TaskSummaryDto[]>();
    expect(local.map((task) => [task.name, task.local?.kind])).toEqual([
      ['Leaf', 'clone'],
      ['Middle', 'pull'],
      ['Root', 'pull'],
    ]);

    // Only tasks the pulled one calls.
    const unrelated = await publicTask('Unrelated');
    await call('POST', `/api/tasks/${root.id}/cancel-pull`, dev);
    expect((await call('POST', `/api/tasks/${root.id}/pull`, dev, { dependencies: [{ taskId: unrelated.id, mode: 'clone' }] })).statusCode).toBe(400);
  });

  it('lets admins release a lock, discarding the puller\'s changes', async () => {
    const task = await publicTask('Stuck');
    await call('POST', `/api/tasks/${task.id}/pull`, dev, {});
    await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: log('unfinished') });
    expect((await call('POST', `/api/tasks/${task.id}/release-lock`, dev)).statusCode).toBe(403);
    const released = (await call('POST', `/api/tasks/${task.id}/release-lock`, admin)).json<TaskDetailDto>();
    expect(released.pulledBy).toBeNull();
    expect(await list('local', dev)).toEqual([]);
    expect(await app.prisma.auditLog.count({ where: { action: 'TASK_LOCK_RELEASE', entityId: String(task.id) } })).toBe(1);
  });

  it('counts folder tasks per workspace', async () => {
    const folder = (await call('POST', '/api/folders', dev, { name: 'Ops' })).json<FolderDto>();
    await publicTask('Shared');
    await call('PUT', `/api/tasks/${(await call('GET', '/api/tasks', dev)).json<TaskSummaryDto[]>()[0]!.id}`, dev, { folderId: folder.id });
    await call('POST', '/api/tasks', dev, { name: 'Mine', folderId: folder.id });
    const count = async (workspace: string, as: string) =>
      (await call('GET', `/api/folders${workspace}`, as)).json<FolderDto[]>().find((candidate) => candidate.id === folder.id)?.taskCount;
    expect(await count('?workspace=public', dev)).toBe(1);
    expect(await count('?workspace=local', dev)).toBe(1);
    expect(await count('', dev)).toBe(2);
    expect(await count('', admin)).toBe(1);
  });
});
