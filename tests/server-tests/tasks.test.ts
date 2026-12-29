import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { TASK_SYNTAX_VERSION, type Command, type FolderDto, type TaskDetailDto, type TaskSummaryDto, type TaskVersionDto } from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let token: string;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  token = (await login(app, 'developer')).body.accessToken;
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, as = token) {
  return app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
}

async function createTask(name = 'Invoice import', extra: object = {}): Promise<TaskDetailDto> {
  const response = await call('POST', '/api/tasks', { name, ...extra });
  expect(response.statusCode).toBe(201);
  return response.json<TaskDetailDto>();
}

const VALID_COMMANDS: Command[] = [
  { id: 'c1', type: 'input', params: { name: 'orderId', type: 'string', required: 'true' } },
  { id: 'c2', type: 'output', params: { name: 'total', type: 'number' } },
  {
    id: 'c3',
    type: 'loop',
    params: { type: 'range', from: '1', to: '3', variable: 'i' },
    body: [{ id: 'c4', type: 'log', params: { message: 'Index: $i$' } }],
  },
];

describe('authorization', () => {
  it.each(['runner', 'user'])('forbids %s from authoring tasks', async (username) => {
    const { body } = await login(app, username);
    expect((await call('GET', '/api/tasks', undefined, body.accessToken)).statusCode).toBe(403);
    expect((await call('GET', '/api/folders', undefined, body.accessToken)).statusCode).toBe(403);
  });

  it('allows admins', async () => {
    const { body } = await login(app, 'admin');
    expect((await call('GET', '/api/tasks', undefined, body.accessToken)).statusCode).toBe(200);
  });
});

describe('folders', () => {
  it('creates nested folders and lists them flat', async () => {
    const parent = (await call('POST', '/api/folders', { name: 'Finance' })).json<FolderDto>();
    const child = (await call('POST', '/api/folders', { name: 'Invoices', parentFolderId: parent.id })).json<FolderDto>();
    const folders = (await call('GET', '/api/folders')).json<FolderDto[]>();
    expect(folders.map((folder) => [folder.name, folder.parentFolderId])).toEqual([
      ['Finance', null],
      ['Invoices', parent.id],
    ]);
    expect(child.parentFolderId).toBe(parent.id);
  });

  it('reports task and subfolder counts so the UI knows which folders can be deleted', async () => {
    const parent = (await call('POST', '/api/folders', { name: 'Finance' })).json<FolderDto>();
    await call('POST', '/api/folders', { name: 'Archive', parentFolderId: parent.id });
    await createTask('Report', { folderId: parent.id });
    const folders = (await call('GET', '/api/folders')).json<FolderDto[]>();
    expect(folders.find((folder) => folder.name === 'Finance')).toMatchObject({ taskCount: 1, subFolderCount: 1 });
    expect(folders.find((folder) => folder.name === 'Archive')).toMatchObject({ taskCount: 0, subFolderCount: 0 });
  });

  it('rejects duplicate names in the same parent', async () => {
    await call('POST', '/api/folders', { name: 'Finance' });
    expect((await call('POST', '/api/folders', { name: 'Finance' })).statusCode).toBe(409);
  });

  it('prevents moving a folder into its own subfolder', async () => {
    const a = (await call('POST', '/api/folders', { name: 'A' })).json<FolderDto>();
    const b = (await call('POST', '/api/folders', { name: 'B', parentFolderId: a.id })).json<FolderDto>();
    expect((await call('PUT', `/api/folders/${a.id}`, { parentFolderId: b.id })).statusCode).toBe(400);
    expect((await call('PUT', `/api/folders/${a.id}`, { parentFolderId: a.id })).statusCode).toBe(400);
  });

  it('only deletes empty folders', async () => {
    const folder = (await call('POST', '/api/folders', { name: 'Finance' })).json<FolderDto>();
    await createTask('Report', { folderId: folder.id });
    expect((await call('DELETE', `/api/folders/${folder.id}`)).statusCode).toBe(409);

    const empty = (await call('POST', '/api/folders', { name: 'Empty' })).json<FolderDto>();
    expect((await call('DELETE', `/api/folders/${empty.id}`)).statusCode).toBe(204);
  });
});

describe('tasks', () => {
  it('creates a task without a version and audits it', async () => {
    const task = await createTask('Invoice import', { description: 'Imports invoices' });
    expect(task).toMatchObject({ name: 'Invoice import', versionNumber: null, commands: [], dslText: '', createdBy: 'developer' });
    expect(await app.prisma.auditLog.count({ where: { action: 'TASK_CREATE' } })).toBe(1);
  });

  it('rejects duplicate and invalid names', async () => {
    await createTask('Invoice import');
    expect((await call('POST', '/api/tasks', { name: 'Invoice import' })).statusCode).toBe(409);
    expect((await call('POST', '/api/tasks', { name: 'bad/name' })).statusCode).toBe(400);
  });

  it('filters by folder and search text', async () => {
    const folder = (await call('POST', '/api/folders', { name: 'HR' })).json<FolderDto>();
    await createTask('Payroll', { folderId: folder.id });
    await createTask('Onboarding');

    const inFolder = (await call('GET', `/api/tasks?folderId=${folder.id}`)).json<TaskSummaryDto[]>();
    const atRoot = (await call('GET', '/api/tasks?folderId=root')).json<TaskSummaryDto[]>();
    const searched = (await call('GET', '/api/tasks?search=pay')).json<TaskSummaryDto[]>();
    expect(inFolder.map((task) => task.name)).toEqual(['Payroll']);
    expect(atRoot.map((task) => task.name)).toEqual(['Onboarding']);
    expect(searched.map((task) => task.name)).toEqual(['Payroll']);
  });

  it('renames and moves a task', async () => {
    const task = await createTask();
    const folder = (await call('POST', '/api/folders', { name: 'Finance' })).json<FolderDto>();
    const response = await call('PUT', `/api/tasks/${task.id}`, { name: 'Invoice sync', folderId: folder.id });
    expect(response.json<TaskDetailDto>()).toMatchObject({ name: 'Invoice sync', folderId: folder.id });
  });

  it('deletes a task together with its versions', async () => {
    const task = await createTask();
    await call('POST', `/api/tasks/${task.id}/versions`, { commands: VALID_COMMANDS, baseVersionNumber: null });
    expect((await call('DELETE', `/api/tasks/${task.id}`)).statusCode).toBe(204);
    expect((await call('GET', `/api/tasks/${task.id}`)).statusCode).toBe(404);
    expect(await app.prisma.taskVersion.count()).toBe(0);
  });
});

describe('task names', () => {
  it('are unique within a folder, not across folders', async () => {
    const finance = (await call('POST', '/api/folders', { name: 'Finance' })).json<FolderDto>();
    const hr = (await call('POST', '/api/folders', { name: 'HR' })).json<FolderDto>();
    expect((await call('POST', '/api/tasks', { name: 'Import', folderId: finance.id })).statusCode).toBe(201);
    expect((await call('POST', '/api/tasks', { name: 'Import', folderId: hr.id })).statusCode).toBe(201);
    expect((await call('POST', '/api/tasks', { name: 'Import' })).statusCode).toBe(201);

    const duplicate = await call('POST', '/api/tasks', { name: 'import', folderId: finance.id });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().message).toContain('in this folder');

    // Moving a task into a folder that has one of the same name is refused too.
    const loose = (await call('POST', '/api/tasks', { name: 'Payroll' })).json<TaskDetailDto>();
    await call('POST', '/api/tasks', { name: 'Payroll', folderId: hr.id });
    expect((await call('PUT', `/api/tasks/${loose.id}`, { folderId: hr.id })).statusCode).toBe(409);
  });
});

describe('versions', () => {
  it('reads versions saved with open $name references in the enclosed $name$ syntax', async () => {
    const task = await createTask();
    await call('POST', `/api/tasks/${task.id}/versions`, { commands: VALID_COMMANDS, baseVersionNumber: null });
    // As saved before enclosed references existed.
    const legacy: Command[] = [
      { id: 'c1', type: 'set', params: { name: 'total', type: 'number', value: '5' } },
      { id: 'c2', type: 'log', params: { message: 'Total $total, first $items[0]' } },
      { id: 'c3', type: 'javascript', params: { code: 'return $total;', output: 'x' } },
    ];
    await app.prisma.taskVersion.updateMany({
      where: { taskId: task.id },
      data: { commandsJson: JSON.stringify(legacy), dslText: 'legacy', syntaxVersion: 1 },
    });

    const read = (await call('GET', `/api/tasks/${task.id}?workspace=public`)).json<TaskDetailDto>();
    expect(read.commands[1]?.params.message).toBe('Total $total$, first $items[0]$');
    expect(read.commands[2]?.params.code).toBe('return $total;');
    expect(read.dslText).toContain('log --message:"Total $total$, first $items[0]$"');

    const saved = (await call('POST', `/api/tasks/${task.id}/versions`, { commands: read.commands, baseVersionNumber: 1 })).json<TaskDetailDto>();
    expect(saved.commands[1]?.params.message).toBe('Total $total$, first $items[0]$');
    expect((await app.prisma.taskVersion.findFirstOrThrow({ where: { taskId: task.id, versionNumber: 2 } })).syntaxVersion).toBe(TASK_SYNTAX_VERSION);
  });

  it('saves valid commands as numbered versions with canonical DSL and line numbers', async () => {
    const task = await createTask();
    const first = await call('POST', `/api/tasks/${task.id}/versions`, {
      commands: VALID_COMMANDS,
      notes: 'Initial',
      baseVersionNumber: null,
    });
    expect(first.statusCode).toBe(201);
    const saved = first.json<TaskDetailDto>();
    expect(saved.versionNumber).toBe(1);
    expect(saved.dslText).toBe(
      [
        'input --name:orderId --type:string --required:true',
        'output --name:total --type:number',
        'loop --type:range --from:1 --to:3 --variable:i',
        '    log --message:"Index: $i$"',
        'endloop',
      ].join('\n'),
    );
    expect(saved.commands[2]?.body?.[0]?.line).toBe(4);

    const second = await call('POST', `/api/tasks/${task.id}/versions`, { commands: [], baseVersionNumber: 1 });
    expect(second.json<TaskDetailDto>().versionNumber).toBe(2);

    const history = (await call('GET', `/api/tasks/${task.id}/versions`)).json<{ versionNumber: number }[]>();
    expect(history.map((version) => version.versionNumber)).toEqual([2, 1]);
    const v1 = (await call('GET', `/api/tasks/${task.id}/versions/1`)).json<TaskVersionDto>();
    expect(v1).toMatchObject({ versionNumber: 1, notes: 'Initial', createdBy: 'developer' });
    expect(v1.commands).toHaveLength(3);
  });

  it('syncs input/output declarations', async () => {
    const task = await createTask();
    await call('POST', `/api/tasks/${task.id}/versions`, { commands: VALID_COMMANDS, baseVersionNumber: null });
    const detail = (await call('GET', `/api/tasks/${task.id}`)).json<TaskDetailDto>();
    expect(detail.inputs).toEqual([{ name: 'orderId', type: 'string', defaultValue: null, isRequired: true }]);
    expect(detail.outputs).toEqual([{ name: 'total', type: 'number' }]);
    const inputs = await app.prisma.taskInput.findMany({ where: { taskId: task.id } });
    const outputs = await app.prisma.taskOutput.findMany({ where: { taskId: task.id } });
    expect(inputs.map((input) => [input.name, input.variableType, input.isRequired])).toEqual([['orderId', 'string', true]]);
    expect(outputs.map((output) => [output.name, output.variableType])).toEqual([['total', 'number']]);
  });

  it('rejects commands that fail validation, listing the problems', async () => {
    const task = await createTask();
    const response = await call('POST', `/api/tasks/${task.id}/versions`, {
      commands: [{ id: 'bad', type: 'log', params: {} }],
      baseVersionNumber: null,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().issues).toEqual([{ path: 'bad', message: 'Missing required parameter --message' }]);
    expect(await app.prisma.taskVersion.count()).toBe(0);
  });

  it('rejects malformed command JSON', async () => {
    const task = await createTask();
    const response = await call('POST', `/api/tasks/${task.id}/versions`, {
      commands: [{ id: 'x', type: 'teleport', params: {} }],
      baseVersionNumber: null,
    });
    expect(response.statusCode).toBe(400);
  });

  it('detects concurrent edits with baseVersionNumber', async () => {
    const task = await createTask();
    await call('POST', `/api/tasks/${task.id}/versions`, { commands: [], baseVersionNumber: null });
    const stale = await call('POST', `/api/tasks/${task.id}/versions`, { commands: [], baseVersionNumber: null });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().message).toContain('saved by someone else');
  });
});
