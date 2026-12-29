import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_EVENTS, AGENT_NAMESPACE, AI_COMMAND_EVENTS, type ExecuteTaskPayload, type PaginatedAuditLogs, type TaskDetailDto } from '@botream/shared';
import { aiCommandRequestSchema, parseExtractFields } from '@botream/shared';
import { buildMessages, normalizeExtract, parseDate, parseNumber } from '../../server/src/services/ai-command-service.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

type Content = string | { type: string; text?: string; image_url?: { url: string } }[];
interface AiCall {
  body: { model: string; messages: { role: string; content: Content }[] };
}
interface Reply {
  ok: boolean;
  reason?: string;
  model?: string;
  answer?: unknown;
}

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];
const aiCalls: AiCall[] = [];
let aiAnswers: string[] = [];

beforeAll(async () => {
  app = await createTestApp({
    aiFetch: async (_url, init) => {
      aiCalls.push({ body: JSON.parse(String(init.body)) as AiCall['body'] });
      const next = aiAnswers.shift();
      if (next === undefined) throw new Error('No fake answer left');
      return Response.json({ choices: [{ message: { content: next } }] });
    },
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (typeof address !== 'object' || address === null) throw new Error('Server is not listening');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  token = (await login(app, 'admin')).body.accessToken;
  aiCalls.length = 0;
  aiAnswers = [];
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) {
  return app.inject({ method, url, headers: bearer(token), ...(payload !== undefined ? { payload: payload as object } : {}) });
}

/** A fake agent that keeps the run going; `running` resolves with the execution id once it runs. */
async function startRun(name = 'Robot-A'): Promise<{ socket: Socket; executionId: string; finish: () => Promise<void> }> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'ROBOT-PC-1', agentVersion: '1.0.0' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  const running = new Promise<string>((resolve) => {
    socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
      ack({ accepted: true });
      void socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' }).then(() => resolve(payload.executionId));
    });
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  const created = (await call('POST', '/api/tasks', { name: 'Read invoices' })).json<TaskDetailDto>();
  await call('POST', `/api/tasks/${created.id}/versions`, { commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }], baseVersionNumber: null });
  expect((await call('POST', '/api/executions', { taskId: created.id })).statusCode).toBe(201);
  const executionId = await running;
  await sleep(50);
  return { socket, executionId, finish: async () => void (await socket.emitWithAck(AGENT_EVENTS.complete, { executionId, status: 'Completed' })) };
}

async function configure(values: Record<string, unknown> = {}): Promise<void> {
  const response = await call('PUT', '/api/settings', {
    values: { 'ai.apiKey': 'nvapi-test-key-1234567890', 'ai.baseUrl': 'https://ai.example.com/v1', 'ai.model': 'test-model', ...values },
  });
  expect(response.statusCode).toBe(200);
}

const ask = (socket: Socket, payload: object) => socket.emitWithAck(AI_COMMAND_EVENTS.request, payload) as Promise<Reply>;

describe('the ai command', () => {
  it('extracts typed fields, repairing an answer that is not JSON, and audits the call', async () => {
    await configure();
    const { socket, executionId, finish } = await startRun();
    aiAnswers.push('Sure! Here are the fields.', '```json\n{"invoiceno": "INV-17", "Total": "1.250,00 EUR", "Date": "01.10.2026", "Paid": "yes", "Lines": "A"}\n```');

    const reply = await ask(socket, {
      executionId,
      action: 'extract',
      fields: [
        { name: 'InvoiceNo', type: 'text' },
        { name: 'Total', type: 'number' },
        { name: 'Date', type: 'date' },
        { name: 'Paid', type: 'boolean' },
        { name: 'Lines', type: 'list' },
        { name: 'Supplier', type: 'text' },
      ],
      instructions: 'Amounts are in EUR',
      text: 'Invoice INV-17 …',
      source: 'invoice.pdf',
    });
    expect(reply).toEqual({ ok: true, model: 'test-model', answer: { InvoiceNo: 'INV-17', Total: 1250, Date: '2026-10-01', Paid: true, Lines: ['A'], Supplier: null } });
    expect(aiCalls).toHaveLength(2);
    const [system, user] = aiCalls[0]!.body.messages;
    expect(system!.content).toContain('- Total (a JSON number');
    expect(system!.content).toContain('Amounts are in EUR');
    expect(user!.content).toContain('Input (from invoice.pdf):');
    expect(aiCalls[1]!.body.messages.at(-1)!.content).toContain('not a valid JSON object');

    await finish();
    const audit = (await call('GET', '/api/audit-logs?action=AI_TASK_COMMAND')).json<PaginatedAuditLogs>();
    expect(audit.items[0]).toMatchObject({ entityType: 'Execution', entityId: executionId, details: { action: 'extract', model: 'test-model', source: 'invoice.pdf' } });
    expect(JSON.stringify(audit.items[0])).not.toContain('INV-17');
  });

  it('classifies into one of the categories and answers questions about pictures', async () => {
    await configure();
    const { socket, executionId, finish } = await startRun();
    aiAnswers.push('{"label": "complaint", "confidence": 1.4, "reason": "Angry about a delay"}', '{"label": "Spam"}', 'It shows an invoice.');

    expect(await ask(socket, { executionId, action: 'classify', categories: ['Invoice', 'Complaint'], text: 'Where is my order?!' })).toEqual({
      ok: true,
      model: 'test-model',
      answer: { Label: 'Complaint', Confidence: 1, Reason: 'Angry about a delay' },
    });
    expect(await ask(socket, { executionId, action: 'classify', categories: ['Invoice', 'Complaint'], text: 'x' })).toEqual({
      ok: false,
      reason: 'The model answered "Spam", which is not one of the categories',
    });
    const picture = await ask(socket, { executionId, action: 'ask', prompt: 'What is this?', images: [{ contentType: 'image/png', data: 'iVBORw0KGgo=' }] });
    expect(picture).toMatchObject({ ok: true, answer: 'It shows an invoice.' });
    const content = aiCalls[2]!.body.messages[1]!.content as { type: string; image_url?: { url: string } }[];
    expect(content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } });
    await finish();
  });

  it('refuses when turned off, not set up, invalid, or the run is not this agent’s', async () => {
    const { socket, executionId, finish } = await startRun();
    expect((await ask(socket, { executionId, action: 'ask', prompt: 'Hi' })).reason).toContain('The ai command is not set up');
    await configure({ 'ai.taskCommands': false });
    expect((await ask(socket, { executionId, action: 'ask', prompt: 'Hi' })).reason).toBe('The ai command is turned off under Administration → Settings → AI');
    expect((await ask(socket, { executionId, action: 'extract', text: 'x' })).reason).toContain('extract needs fields');

    await configure({ 'ai.taskCommands': true });
    await finish();
    // The run is over: no more calls for it.
    expect((await ask(socket, { executionId, action: 'ask', prompt: 'Hi' })).reason).toBe('The execution is not running on this agent');
    expect(aiCalls).toHaveLength(0);
  });

  it('reads numbers and dates as people write them', () => {
    expect([parseNumber('1.250,00 EUR'), parseNumber('$1,250.50'), parseNumber('12,5'), parseNumber('1,250'), parseNumber('1.250.000'), parseNumber('-3'), parseNumber('n/a')]).toEqual([
      1250, 1250.5, 12.5, 1250, 1250000, -3, null,
    ]);
    expect([parseDate('2026-10-01T00:00:00Z'), parseDate('1.10.2026'), parseDate('October 1st')]).toEqual(['2026-10-01', '2026-10-01', 'October 1st']);
  });
  it('extracts tables of document understanding as typed rows, and takes several page pictures', () => {
    const fields = [
      { name: 'InvoiceNo', type: 'text' as const },
      { name: 'Lines', type: 'table' as const, columns: [{ name: 'Item', type: 'text' as const }, { name: 'Amount', type: 'number' as const }] },
    ];
    expect(normalizeExtract(fields, { invoiceno: 'INV-1', lines: [{ item: 'Paper', amount: '1.250,50' }, { Item: 'Toner' }, 'noise'] })).toEqual({
      InvoiceNo: 'INV-1',
      Lines: [{ Item: 'Paper', Amount: 1250.5 }, { Item: 'Toner', Amount: null }],
    });
    expect(normalizeExtract(fields, { InvoiceNo: 'INV-2', Lines: 'none' })).toEqual({ InvoiceNo: 'INV-2', Lines: [] });

    const picture = { contentType: 'image/jpeg' as const, data: 'AAAA' };
    const request = { executionId: '1', action: 'extract' as const, fields, text: 'INVOICE INV-1', images: [picture, picture, picture] };
    expect(aiCommandRequestSchema.safeParse(request).success).toBe(true);
    expect(aiCommandRequestSchema.safeParse({ ...request, images: Array(6).fill(picture) }).success).toBe(false);
    expect(aiCommandRequestSchema.safeParse({ ...request, fields: [{ name: 'Lines', type: 'table' }] }).success).toBe(false);
    const [system, user] = buildMessages(request);
    expect(system!.content).toContain('"Item" (text), "Amount" (a JSON number');
    expect(Array.isArray(user!.content) && user!.content.length).toBe(4);
  });

  it('parses --fields with table columns', () => {
    expect(parseExtractFields('No, Lines:table(Item, Qty:number), Tags:list')).toEqual({
      fields: [{ name: 'No', type: 'text' }, { name: 'Lines', type: 'table', columns: [{ name: 'Item', type: 'text' }, { name: 'Qty', type: 'number' }] }, { name: 'Tags', type: 'list' }],
    });
    expect(parseExtractFields('Lines:table')).toEqual({ error: 'Lines: a table needs columns, e.g. Lines:table(Description, Amount:number)' });
    expect(parseExtractFields('A, a')).toEqual({ error: 'a is listed twice' });
  });
});
