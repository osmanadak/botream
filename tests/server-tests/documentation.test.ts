import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parseDsl, type Command, type ImproveDocumentationResponse, type TaskDetailDto, type TaskDocumentationDto } from '@botream/shared';
import { splitAnswer } from '../../server/src/services/task-documentation-service.js';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';
import { pdfObjects, pdfText, squeeze } from './setup/pdf-text.js';

let app: FastifyInstance;
let dev: string;
let admin: string;
let runner: string;
const prompts: { role: string; content: string }[][] = [];
let answers: string[] = [];

const SECRETS = ['S3cr3t!', 'Pa55word!', 'abc123token'];

/** Turkish-only letters (İ ş ğ ı) in the task name too: names are NVarChar like the written parts. */
const TASK_NAME = 'Fatura İşleme Raporu ğüşıöç';
const SOURCE = `comment --text:"Günlük faturaları işler"
input --name:customer --type:string --default:"ACME"
output --name:total --type:number
set --name:cred --type:credential --vault:"Finans" --credential:"ERP kullanıcısı"
set --name:dbPassword --type:string --value:"Pa55word!"
step --description:"Portala giriş"
  browser --action:open --url:"https://portal.example.com" --output:page
endstep
try
  database --action:connect --provider:sqlserver --connectionstring:"Server=db01;Database=Sales;User Id=sa;Password=S3cr3t!" --session:sales
catch --error:err
  log --message:"Hata: $err.Message$"
endtry
restapi --action:get --url:"https://api.example.com/orders" --headers:"Authorization=Bearer abc123token" --output:resp`;

const commands = (source: string): Command[] => parseDsl(source).commands;

beforeAll(async () => {
  app = await createTestApp({
    aiFetch: async (_url, init) => {
      prompts.push((JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] }).messages);
      const content = answers.shift();
      if (content === undefined) throw new Error('No fake answer left');
      return Response.json({ choices: [{ message: { role: 'assistant', content } }] });
    },
  });
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  prompts.length = 0;
  answers = [];
  dev = (await login(app, 'developer')).body.accessToken;
  admin = (await login(app, 'admin')).body.accessToken;
  runner = (await login(app, 'runner')).body.accessToken;
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, as: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
}

/** A task created, saved and pushed by the developer. */
async function publicTask(name = TASK_NAME, source = SOURCE): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', dev, { name })).json<TaskDetailDto>();
  expect((await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: commands(source) })).statusCode).toBe(200);
  const pushed = await call('POST', `/api/tasks/${task.id}/push`, dev, { notes: 'İlk sürüm' });
  expect(pushed.statusCode).toBe(200);
  return pushed.json<TaskDetailDto>();
}

async function configureAi(): Promise<void> {
  const response = await call('PUT', '/api/settings', admin, {
    values: { 'ai.apiKey': 'nvapi-test-key-1234567890', 'ai.baseUrl': 'https://ai.example.com/v1/', 'ai.model': 'test-model', 'ai.maxTokens': 2048 },
  });
  expect(response.statusCode).toBe(200);
}

describe('task documentation', () => {
  it('generates the technical summary from the published version, without secrets', async () => {
    const task = await publicTask();
    const response = await call('GET', `/api/tasks/${task.id}/documentation`, dev);
    expect(response.statusCode).toBe(200);
    const doc = response.json<TaskDocumentationDto>();
    expect(doc).toMatchObject({
      taskId: task.id,
      name: TASK_NAME,
      source: 'published',
      versionNumber: 1,
      currentVersionNumber: 1,
      technicalDescription: '',
      developerNotes: '',
      documentationVersion: null,
      canEdit: true,
      aiAvailable: false,
      versions: [{ versionNumber: 1, createdBy: 'developer', notes: 'İlk sürüm' }],
      runs: { total: 0, successRate: null },
    });
    expect(doc.summary.purpose).toEqual({ steps: ['Portala giriş'], comments: ['Günlük faturaları işler'] });
    expect(doc.summary.databases).toEqual([{ session: 'sales', provider: 'sqlserver', server: 'db01', database: 'Sales', fromVariable: null }]);
    expect(doc.summary.credentials).toEqual([{ vault: 'Finans', credential: 'ERP kullanıcısı', usedBy: ['set cred'] }]);
    for (const secret of SECRETS) expect(response.body).not.toContain(secret);
  });

  it('is for people who see tasks; others are refused', async () => {
    const task = await publicTask();
    expect((await call('GET', `/api/tasks/${task.id}/documentation`, runner)).statusCode).toBe(403);
    expect((await call('GET', `/api/tasks/${task.id}/documentation.pdf`, runner)).statusCode).toBe(403);
    expect((await call('PUT', `/api/tasks/${task.id}/documentation`, runner, { technicalDescription: 'x', developerNotes: '' })).statusCode).toBe(403);
    expect((await call('POST', `/api/tasks/${task.id}/documentation/improve`, runner, {})).statusCode).toBe(403);
    // A task never pushed exists only for its creator.
    const draft = (await call('POST', '/api/tasks', dev, { name: 'Taslak' })).json<TaskDetailDto>();
    expect((await call('GET', `/api/tasks/${draft.id}/documentation?source=local`, admin)).statusCode).toBe(404);
    expect((await call('GET', `/api/tasks/${draft.id}/documentation?source=local`, dev)).statusCode).toBe(200);
    expect((await call('GET', `/api/tasks/${draft.id}/documentation`, dev)).statusCode).toBe(404);
  });

  it('saves the written parts with the version they describe, audited, and shows when the task changed since', async () => {
    const task = await publicTask();
    const saved = await call('PUT', `/api/tasks/${task.id}/documentation`, dev, { technicalDescription: '## Amaç\n\nFaturaları işler.', developerNotes: '- Portal yavaş olabilir' });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<TaskDocumentationDto>()).toMatchObject({
      technicalDescription: '## Amaç\n\nFaturaları işler.',
      developerNotes: '- Portal yavaş olabilir',
      documentationVersion: 1,
      documentationUpdatedBy: 'developer',
    });
    const audit = await app.prisma.auditLog.findFirstOrThrow({ where: { action: 'TASK_DOCUMENTATION_UPDATE', entityId: String(task.id) } });
    expect(audit.details).toContain('technicalDescription');
    expect(audit.details).not.toContain('Faturaları işler');

    // A new version: the summary follows it at once, the written parts stay (version 1 → 2).
    await call('POST', `/api/tasks/${task.id}/pull`, dev, {});
    await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: commands(`${SOURCE}\nrestapi --action:get --url:"https://api.example.com/v2" --output:second`) });
    await call('POST', `/api/tasks/${task.id}/push`, dev, {});
    const doc = (await call('GET', `/api/tasks/${task.id}/documentation`, admin)).json<TaskDocumentationDto>();
    expect(doc).toMatchObject({ versionNumber: 2, currentVersionNumber: 2, documentationVersion: 1, technicalDescription: '## Amaç\n\nFaturaları işler.' });
    expect(doc.summary.urls.map((url) => url.url)).toContain('https://api.example.com/v2');
  });

  it('generates from the local copy when asked', async () => {
    const task = await publicTask();
    await call('POST', `/api/tasks/${task.id}/pull`, dev, {});
    await call('PUT', `/api/tasks/${task.id}/draft`, dev, { commands: commands('log --message:"Yerel"\nqueue --action:add --queue:"Faturalar" --data:"x"') });
    const local = (await call('GET', `/api/tasks/${task.id}/documentation?source=local`, dev)).json<TaskDocumentationDto>();
    expect(local).toMatchObject({ source: 'local', versionNumber: 1, localModified: true, hasLocalCopy: true });
    expect(local.summary.queues).toEqual([{ name: 'Faturalar', actions: ['add'] }]);
    const published = (await call('GET', `/api/tasks/${task.id}/documentation`, dev)).json<TaskDocumentationDto>();
    expect(published.summary.queues).toEqual([]);
    expect((await call('GET', `/api/tasks/${task.id}/documentation?source=local`, admin)).statusCode).toBe(404);
  });

  it('refuses texts that are too long', async () => {
    const task = await publicTask();
    const response = await call('PUT', `/api/tasks/${task.id}/documentation`, dev, { technicalDescription: 'x'.repeat(100_001), developerNotes: '' });
    expect(response.statusCode).toBe(400);
  });
});

describe('documentation PDF', () => {
  it('is a PDF with an embedded font, the task name and Turkish letters intact, and no secrets', async () => {
    const task = await publicTask();
    await call('PUT', `/api/tasks/${task.id}/documentation`, dev, { technicalDescription: '## Amaç\n\nFaturaları **işler** ve kaydeder.', developerNotes: 'Şifre kasada tutulur.' });
    const response = await call('GET', `/api/tasks/${task.id}/documentation.pdf?lang=tr`, dev);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent(`${TASK_NAME} - v1.pdf`)}`);
    const pdf = response.rawPayload;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');

    const dicts = [...pdfObjects(pdf).values()].map((object) => object.dict).join('\n');
    expect(dicts).toMatch(/\/FontFile2/);
    expect(dicts).toMatch(/\/BaseFont \/[A-Z]{6}\+Roboto/);
    expect(dicts).not.toMatch(/\/BaseFont \/Helvetica/);

    const text = squeeze(pdfText(pdf));
    for (const phrase of ['Botream', TASK_NAME, 'Teknik doküman', 'İçindekiler', 'Teknik açıklama', 'Faturaları işler ve kaydeder.', 'Geliştirici notları', 'Şifre kasada tutulur.', 'Portala giriş', 'db01', 'Sales', 'https://portal.example.com', 'Sürüm geçmişi', 'İlk sürüm']) {
      expect(text).toContain(squeeze(phrase));
    }
    expect(text).toContain(squeeze('Sayfa 2 / '));
    for (const secret of [...SECRETS, 'User Id=sa']) expect(text).not.toContain(squeeze(secret));
    expect(text.toLowerCase()).not.toMatch(/signature|imza|approv|onay/);
  });

  it('writes its labels in English when asked', async () => {
    const task = await publicTask();
    const response = await call('GET', `/api/tasks/${task.id}/documentation.pdf?lang=en`, dev);
    expect(response.statusCode).toBe(200);
    const text = squeeze(pdfText(response.rawPayload));
    for (const phrase of ['Technical documentation', 'Contents', 'Technical description', 'Developer notes', 'Not written yet.', 'Process flow', 'Page 2 of']) {
      expect(text).toContain(squeeze(phrase));
    }
    expect(text).toContain(squeeze(`Botream · ${TASK_NAME} · version 1`));
  });
});

describe('Improve with AI', () => {
  it('is refused while no AI model is set up', async () => {
    const task = await publicTask();
    const response = await call('POST', `/api/tasks/${task.id}/documentation/improve`, dev, { language: 'tr' });
    expect(response.statusCode).toBe(409);
    expect(response.json<{ message: string }>().message).toContain('Improve with AI is not set up');
  });

  it('sends the summary and the texts, and returns the rewrite without saving it', async () => {
    await configureAi();
    const task = await publicTask();
    answers.push('===TECHNICAL DESCRIPTION===\n## Amaç\nFaturaları işler.\n\n## Girdiler\n- customer\n===DEVELOPER NOTES===\n- Portal yavaş olabilir.');
    const response = await call('POST', `/api/tasks/${task.id}/documentation/improve`, dev, {
      language: 'tr',
      technicalDescription: 'faturalar işlenir',
      developerNotes: 'portal yavaş',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<ImproveDocumentationResponse>()).toEqual({
      technicalDescription: '## Amaç\nFaturaları işler.\n\n## Girdiler\n- customer',
      developerNotes: '- Portal yavaş olabilir.',
      model: 'test-model',
    });
    const [system, user] = prompts[0]!;
    expect(system!.content).toContain('"Amaç", "Girdiler", "İşlem adımları"');
    expect(user!.content).toContain('Write both parts in Turkish');
    expect(user!.content).toContain('faturalar işlenir');
    expect(user!.content).toContain('https://portal.example.com');
    for (const secret of SECRETS) expect(JSON.stringify(prompts)).not.toContain(secret);

    const doc = (await call('GET', `/api/tasks/${task.id}/documentation`, dev)).json<TaskDocumentationDto>();
    expect(doc).toMatchObject({ technicalDescription: '', aiAvailable: true });
    expect(await app.prisma.auditLog.count({ where: { action: 'AI_IMPROVE_DOCUMENTATION' } })).toBe(1);
  });

  it('reads the two parts of an answer', () => {
    expect(splitAnswer('===TECHNICAL DESCRIPTION===\n```markdown\n# A\n```\n=== DEVELOPER NOTES ===\n- b')).toEqual({ technicalDescription: '# A', developerNotes: '- b' });
    expect(splitAnswer('==TECHNICAL DESCRIPTION==\nonly this')).toEqual({ technicalDescription: 'only this', developerNotes: '' });
    expect(splitAnswer('no markers')).toBeNull();
  });
});
