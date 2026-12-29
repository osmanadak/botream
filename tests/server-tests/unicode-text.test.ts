import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  AgentGroupDto,
  BusinessUnitDto,
  CredentialDto,
  FolderDto,
  GlobalValueDto,
  PaginatedWorkItems,
  ScheduleDto,
  TaskDetailDto,
  TriggerDto,
  TriggerWithToken,
  UserDto,
  VaultDto,
  WorkQueueDto,
} from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

/**
 * Text people type is stored as NVarChar: Turkish letters outside the single-byte code page
 * (İ ş ğ ı) must come back exactly as written, not as "I s g i" or "?".
 */
const TEXT = 'İşlem Çağrı ğüşıöç ÖÜ';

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
  token = (await login(app, 'admin')).body.accessToken;
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) {
  return app.inject({ method, url, headers: bearer(token), ...(payload !== undefined ? { payload: payload as object } : {}) });
}

async function created<T>(url: string, payload: unknown): Promise<T> {
  const response = await call('POST', url, payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<T>();
}

describe('Unicode text columns', () => {
  it('keeps Turkish letters in every user-facing name through the API', async () => {
    const folder = await created<FolderDto>('/api/folders', { name: `${TEXT} klasör` });
    const task = await created<TaskDetailDto>('/api/tasks', { name: TEXT, description: TEXT, folderId: folder.id });
    expect((await call('POST', `/api/tasks/${task.id}/versions`, { commands: [{ id: 'a', type: 'log', params: { message: TEXT } }], baseVersionNumber: null })).statusCode).toBeLessThan(300);

    const user = await created<UserDto>('/api/users', { username: 'turkish.user', email: 'turkish@test.local', password: 'Passw0rd-Test', firstName: `${TEXT} Ad`, lastName: `${TEXT} Soyad`, roles: ['Runner'] });
    const vault = await created<VaultDto>('/api/vaults', { name: `${TEXT} kasa`, description: TEXT });
    const credential = await created<CredentialDto>(`/api/vaults/${vault.id}/credentials`, { name: `${TEXT} hesap`, username: 'kullanıcı.İŞ', password: 'Secret123', description: TEXT });
    const group = await created<AgentGroupDto>('/api/agent-groups', { name: `${TEXT} robotlar`, description: TEXT });
    const schedule = await created<ScheduleDto>('/api/schedules', { name: `${TEXT} plan`, taskId: task.id, cronExpression: '0 3 * * *' });
    const trigger = (await created<TriggerWithToken>('/api/triggers', { name: `${TEXT} tetik`, type: 'webhook', taskId: task.id })).trigger;
    const queue = await created<WorkQueueDto>('/api/queues', { name: `${TEXT} kuyruk`, description: TEXT });
    const global = await created<GlobalValueDto>('/api/global-values', { name: 'TurkishText', type: 'string', value: TEXT, description: TEXT });
    const unit = await created<BusinessUnitDto>('/api/business-units', { name: `${TEXT} birim`, description: TEXT });
    expect((await call('POST', `/api/queues/${queue.id}/items`, { data: { text: TEXT }, reference: `${TEXT}-1` })).statusCode).toBe(201);

    // Read everything back from the database through the API.
    expect((await call('GET', '/api/folders')).json<FolderDto[]>().find((item) => item.id === folder.id)?.name).toBe(`${TEXT} klasör`);
    expect((await call('GET', `/api/tasks/${task.id}`)).json<TaskDetailDto>()).toMatchObject({ name: TEXT, description: TEXT });
    expect((await call('GET', `/api/users/${user.id}`)).json<UserDto>()).toMatchObject({ firstName: `${TEXT} Ad`, lastName: `${TEXT} Soyad` });
    expect((await call('GET', '/api/vaults')).json<VaultDto[]>().find((item) => item.id === vault.id)).toMatchObject({ name: `${TEXT} kasa`, description: TEXT });
    expect((await call('GET', `/api/vaults/${vault.id}/credentials`)).json<CredentialDto[]>().find((item) => item.id === credential.id)).toMatchObject({ name: `${TEXT} hesap`, username: 'kullanıcı.İŞ', description: TEXT });
    expect((await call('GET', '/api/agent-groups')).json<AgentGroupDto[]>().find((item) => item.id === group.id)).toMatchObject({ name: `${TEXT} robotlar`, description: TEXT });
    expect((await call('GET', '/api/schedules')).json<ScheduleDto[]>().find((item) => item.id === schedule.id)).toMatchObject({ name: `${TEXT} plan`, taskName: TEXT });
    expect((await call('GET', `/api/triggers/${trigger.id}`)).json<TriggerDto>()).toMatchObject({ name: `${TEXT} tetik`, taskName: TEXT });
    expect((await call('GET', `/api/queues/${queue.id}`)).json<WorkQueueDto>()).toMatchObject({ name: `${TEXT} kuyruk`, description: TEXT });
    expect((await call('GET', '/api/global-values')).json<GlobalValueDto[]>().find((item) => item.id === global.id)).toMatchObject({ value: TEXT, description: TEXT });
    expect((await call('GET', '/api/business-units')).json<BusinessUnitDto[]>().find((item) => item.id === unit.id)).toMatchObject({ name: `${TEXT} birim`, description: TEXT });
    const items = (await call('GET', `/api/queues/${queue.id}/items?search=${encodeURIComponent(TEXT)}`)).json<PaginatedWorkItems>();
    expect(items.items.map((item) => item.reference)).toEqual([`${TEXT}-1`]);

    // The recreated unique constraint still applies to the Unicode name.
    expect((await call('POST', '/api/tasks', { name: TEXT, folderId: folder.id })).statusCode).toBe(409);
  });

  it('stores the columns the API validates more strictly (identifiers, agent reports) without loss', async () => {
    const { prisma } = app;
    const user = await prisma.user.create({ data: { username: `${TEXT}.dizin`, email: `çağrı@örnek.com.tr`, passwordHash: 'x' } });
    expect(await prisma.user.findUniqueOrThrow({ where: { username: `${TEXT}.dizin` } })).toMatchObject({ id: user.id, email: 'çağrı@örnek.com.tr' });

    const agent = await prisma.agent.create({ data: { name: `${TEXT} robot`, machineKey: 'unicode-machine-key-000000', machineName: 'MUHASEBE-İŞ-PC' } });
    expect(await prisma.agent.findUniqueOrThrow({ where: { name: `${TEXT} robot` } })).toMatchObject({ id: agent.id, machineName: 'MUHASEBE-İŞ-PC' });

    const global = await prisma.globalValue.create({ data: { name: 'Şirketİsmi', type: 'string', value: TEXT } });
    expect((await prisma.globalValue.findUniqueOrThrow({ where: { id: global.id } })).name).toBe('Şirketİsmi');

    const admin = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const task = await prisma.task.create({ data: { name: TEXT, createdById: admin.id } });
    await prisma.taskInput.create({ data: { taskId: task.id, name: 'müşteriAdı', variableType: 'string' } });
    await prisma.taskOutput.create({ data: { taskId: task.id, name: 'toplamTutar', variableType: 'number' } });
    await prisma.taskVariable.create({ data: { taskId: task.id, name: 'işlemNo', variableType: 'string', description: TEXT } });
    const back = await prisma.task.findUniqueOrThrow({ where: { id: task.id }, include: { inputs: true, variables: true } });
    expect(back.name).toBe(TEXT);
    expect(back.inputs[0]!.name).toBe('müşteriAdı');
    expect(back.variables[0]).toMatchObject({ name: 'işlemNo', description: TEXT });

    await prisma.systemSetting.create({ data: { settingKey: 'unicode.test', settingValue: '1', category: 'Genel ayarlar İş' } });
    expect((await prisma.systemSetting.findUniqueOrThrow({ where: { settingKey: 'unicode.test' } })).category).toBe('Genel ayarlar İş');

    const audit = await prisma.auditLog.create({ data: { action: 'TEST', entityType: 'Task', entityId: TEXT } });
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'Task', entityId: TEXT } })).id).toBe(audit.id);
  });
});
