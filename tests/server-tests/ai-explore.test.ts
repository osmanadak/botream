import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_NAMESPACE, EXPLORE_EVENTS, type ExploreSessionDto, type PaginatedAuditLogs } from '@task1/shared';
import { describeElement } from '../../server/src/services/ai-explore-service.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

interface AiCall {
  body: { messages: { role: string; content: string }[] };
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
      const next = aiAnswers.shift() ?? '{"thought": "Nothing left", "action": {"type": "done", "summary": "Fallback"}}';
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
  await call('PUT', '/api/settings', { values: { 'ai.apiKey': 'nvapi-test-key-1234567890', 'ai.baseUrl': 'https://ai.example.com/v1', 'ai.model': 'test-model' } });
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, authToken = token) {
  return app.inject({ method, url, headers: bearer(authToken), ...(payload !== undefined ? { payload: payload as object } : {}) });
}

const element = (selector: string, text: string) => ({
  selector,
  css: selector,
  xpath: selector,
  tagName: 'button',
  text,
  url: 'https://crm.example.com/',
  pageTitle: 'CRM',
  properties: [{ name: 'tag', value: 'button', use: true }],
});

const page = {
  url: 'https://crm.example.com/',
  title: 'CRM',
  text: 'Customers Search',
  elements: [
    { n: 1, tag: 'input', type: 'search', label: 'Search' },
    { n: 2, tag: 'button', text: 'Search' },
    { n: 3, tag: 'button', text: 'Delete customer' },
    { n: 4, tag: 'input', type: 'text', label: 'User' },
    { n: 5, tag: 'input', type: 'password', label: 'Password' },
    { n: 6, tag: 'button', text: 'Log in' },
  ],
};

/** A fake tray agent that explores: it answers every action with a recorded step and the same page. */
async function connectExplorer(capabilities = ['explore']): Promise<{ actions: Record<string, unknown>[]; ended: string[] }> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-explorer'.padEnd(24, '0'), name: 'Robot-E', machineName: 'PC', agentVersion: '1.0.0', capabilities },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  const actions: Record<string, unknown>[] = [];
  const ended: string[] = [];
  socket.on(EXPLORE_EVENTS.start, (payload: { url: string }, ack: (reply: unknown) => void) =>
    ack({ ok: true, result: { step: { action: 'open', source: 'web', url: payload.url, at: 1 }, snapshot: page } }),
  );
  socket.on(EXPLORE_EVENTS.act, (payload: { action: Record<string, unknown> }, ack: (reply: unknown) => void) => {
    const action = payload.action;
    actions.push(action);
    if (action.type === 'read') return ack({ ok: true, result: { snapshot: page } });
    const target = page.elements.find((candidate) => candidate.n === action.element)!;
    const step =
      action.type === 'type'
        ? { action: 'settext', source: 'web', value: action.text, at: 2, element: element(`#e${target.n}`, '') }
        : { action: 'click', source: 'web', at: 3, element: element(`#e${target.n}`, target.text ?? '') };
    ack({ ok: true, result: { step, snapshot: page } });
  });
  socket.on(EXPLORE_EVENTS.end, (payload: { sessionId: string }) => ended.push(payload.sessionId));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return { actions, ended };
}

async function waitFor(id: string, until: (session: ExploreSessionDto) => boolean): Promise<ExploreSessionDto> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const session = (await call('GET', `/api/ai/explore/${id}`)).json<ExploreSessionDto>();
    if (until(session)) return session;
    await sleep(50);
  }
  throw new Error('The exploration did not get there');
}

const turn = (thought: string, action: object) => JSON.stringify({ thought, action });

describe('AI exploration', () => {
  it('records each action, asks before clicks that cannot be undone, lets the person log in, and returns the steps', async () => {
    const agent = await connectExplorer();
    aiAnswers.push(
      turn('Search for the customer', { type: 'type', element: 1, text: 'Ahmet' }),
      turn('Wrong number', { type: 'click', element: 9 }),
      turn('Start the search', { type: 'click', element: 2 }),
      turn('Delete as asked', { type: 'click', element: 3 }),
      turn('Log in first', { type: 'login', username: 4, password: 5, submit: 6 }),
      turn('All done', { type: 'done', summary: 'Searches a customer and deletes them' }),
    );
    const started = await call('POST', '/api/ai/explore', { prompt: 'Delete the customer Ahmet', url: 'https://crm.example.com' });
    expect(started.statusCode).toBe(201);
    const id = started.json<ExploreSessionDto>().id;

    const approval = await waitFor(id, (session) => session.question !== null);
    expect(approval.question).toEqual({ kind: 'approve', text: 'The model wants to click [3] button "Delete customer". This may not be undoable.' });
    expect((await call('POST', `/api/ai/explore/${id}/answer`, { decision: 'skip' })).statusCode).toBe(200);

    const loginQuestion = await waitFor(id, (session) => session.question?.kind === 'login');
    expect(loginQuestion.status).toBe('waiting');
    await call('POST', `/api/ai/explore/${id}/answer`, { decision: 'continue' });

    const done = await waitFor(id, (session) => session.status === 'done');
    expect(done.result!.summary).toBe('Searches a customer and deletes them');
    expect(done.result!.steps.map((step) => [step.action, step.value ?? null])).toEqual([
      ['open', null],
      ['settext', 'Ahmet'],
      ['click', null],
      ['click', null],
      ['settext', '$login.Username$'],
      ['settext', '$login.Password$'],
      ['click', null],
    ]);
    // The delete click was recorded, not done; the login fields were not typed into.
    expect(agent.actions.filter((action) => action.perform === false).map((action) => action.element)).toEqual([3, 4, 5, 6]);
    expect(agent.actions.at(-1)).toEqual({ type: 'read' });
    expect(agent.ended).toEqual([id]);

    // The model saw the numbered elements, its earlier actions and its failure.
    const lastPrompt = aiCalls.at(-1)!.body.messages[1]!.content;
    expect(lastPrompt).toContain('[2] button "Search"');
    expect(lastPrompt).toContain('FAILED: there is no element [9] on this page');
    expect(lastPrompt).toContain('(recorded but not done: the person did not allow it)');
    expect(done.log.some((entry) => entry.kind === 'thought' && entry.text === 'Search for the customer')).toBe(true);

    const audit = (await call('GET', '/api/audit-logs?action=AI_EXPLORE')).json<PaginatedAuditLogs>();
    expect(audit.items[0]).toMatchObject({ details: { host: 'crm.example.com', model: 'test-model' } });
  });

  it('stops on request and keeps the steps so far', async () => {
    await connectExplorer();
    aiAnswers.push(turn('Type', { type: 'type', element: 1, text: 'x' }), turn('Ask', { type: 'ask_user', question: 'Which customer?' }));
    const id = (await call('POST', '/api/ai/explore', { prompt: 'Something', url: 'https://crm.example.com' })).json<ExploreSessionDto>().id;
    await waitFor(id, (session) => session.question?.kind === 'ask');
    await call('POST', `/api/ai/explore/${id}/stop`);
    const stopped = await waitFor(id, (session) => session.status === 'stopped');
    expect(stopped.result!.steps).toHaveLength(2);

    // Only the person who started it sees it.
    const developer = (await login(app, 'developer')).body.accessToken;
    expect((await call('GET', `/api/ai/explore/${id}`, undefined, developer)).statusCode).toBe(404);
  });

  it('needs an agent that can explore and an http address', async () => {
    await connectExplorer([]);
    const old = await call('POST', '/api/ai/explore', { prompt: 'x', url: 'https://crm.example.com' });
    expect(old.statusCode).toBe(409);
    expect(old.json().message).toContain('cannot explore');
    expect((await call('POST', '/api/ai/explore', { prompt: 'x', url: 'ftp://files' })).statusCode).toBe(400);
  });

  it('describes elements in one line', () => {
    expect(describeElement({ n: 7, tag: 'input', type: 'email', label: 'E-mail', value: 'a@b.c', offscreen: true })).toBe('[7] input type=email label="E-mail" value="a@b.c" (below/above the visible area)');
    expect(describeElement({ n: 2, tag: 'select', options: ['A', 'B'], checked: false })).toBe('[2] select unchecked options=["A","B"]');
  });
});
