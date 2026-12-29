import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_NAMESPACE, EXPLORE_EVENTS, type ExploreSessionDto, type PaginatedAuditLogs } from '@botream/shared';
import { describeChange, type Snapshot } from '../../server/src/services/ai-explore-page.js';
import { describeElement, refusesPictures } from '../../server/src/services/ai-explore-service.js';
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
/** The fake agent sends this picture of the browser (null: none). */
let pictureFor: string | null = null;
/** The fake provider refuses requests with pictures, like a text-only model. */
let refusePictures = false;

beforeAll(async () => {
  app = await createTestApp({
    aiFetch: async (_url, init) => {
      const body = JSON.parse(String(init.body)) as AiCall['body'];
      aiCalls.push({ body });
      if (refusePictures && body.messages.some((message) => typeof message.content !== 'string')) {
        return Response.json({ error: { message: 'Image input is not supported by this model' } }, { status: 400 });
      }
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
  today: { date: '2026-10-07', time: '09:30', weekday: 'Wednesday', locale: 'tr-TR', timeZone: 'Europe/Istanbul', localDate: '07.10.2026' },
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
  const picture = (wanted: unknown) => (wanted === true && pictureFor ? { screenshot: pictureFor } : {});
  socket.on(EXPLORE_EVENTS.start, (payload: { url: string; screenshot?: boolean }, ack: (reply: unknown) => void) =>
    ack({ ok: true, result: { step: { action: 'open', source: 'web', url: payload.url, at: 1 }, snapshot: page, ...picture(payload.screenshot) } }),
  );
  socket.on(EXPLORE_EVENTS.act, (payload: { action: Record<string, unknown> }, ack: (reply: unknown) => void) => {
    const action = payload.action;
    actions.push(action);
    if (action.type === 'read') return ack({ ok: true, result: { snapshot: page, ...picture(action.screenshot) } });
    const target = page.elements.find((candidate) => candidate.n === action.element)!;
    const step =
      action.type === 'type'
        ? { action: 'settext', source: 'web', value: action.text, at: 2, element: element(`#e${target.n}`, ''), ...(action.computed ? { valueRule: action.computed } : {}) }
        : { action: 'click', source: 'web', at: 3, element: element(`#e${target.n}`, target.text ?? '') };
    ack({ ok: true, result: { step, snapshot: page, ...picture(action.screenshot) } });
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
    expect(agent.actions.at(-1)).toEqual({ type: 'read', screenshot: true });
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

  it('shows the page as a picture, falls back to text when the model refuses pictures, and passes computed values on', async () => {
    const agent = await connectExplorer();
    pictureFor = 'AAAA';
    refusePictures = true;
    aiAnswers.push(
      turn('Two days ago', { type: 'type', element: 1, text: '05.10.2026', computed: 'today minus 2 days, as dd.MM.yyyy' }),
      turn('Done', { type: 'done', summary: 'Searches' }),
    );
    const id = (await call('POST', '/api/ai/explore', { prompt: 'Search for 2 days ago', url: 'https://crm.example.com' })).json<ExploreSessionDto>().id;
    const done = await waitFor(id, (session) => session.status === 'done');

    // First the picture went along; the provider refused it, so the same turn went again as text, and so did the next.
    const [withPicture, textOnly, next] = aiCalls.map((entry) => entry.body.messages[1]!.content as unknown);
    expect(withPicture).toEqual([expect.objectContaining({ type: 'text' }), { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }]);
    expect(typeof textOnly).toBe('string');
    expect(typeof next).toBe('string');
    expect(done.log.some((entry) => entry.text.includes('does not read images'))).toBe(true);
    // Later steps no longer ask the agent for pictures.
    expect(agent.actions[0]).toMatchObject({ type: 'type', text: '05.10.2026', computed: 'today minus 2 days, as dd.MM.yyyy', screenshot: false });
    expect(done.result!.steps[1]).toMatchObject({ action: 'settext', value: '05.10.2026', valueRule: 'today minus 2 days, as dd.MM.yyyy' });

    // The model got the browser's date and what its action changed.
    expect(textOnly).toContain('Today in the browser: Wednesday 2026-10-07 09:30');
    expect(next).toContain('(computed: today minus 2 days, as dd.MM.yyyy) → nothing visible changed');
    pictureFor = null;
    refusePictures = false;
  });

  it('describes elements in one line', () => {
    expect(describeElement({ n: 7, tag: 'input', type: 'email', label: 'E-mail', value: 'a@b.c', offscreen: true })).toBe('[7] input type=email label="E-mail" value="a@b.c" (scroll to see it)');
    expect(describeElement({ n: 2, tag: 'select', options: ['A', 'B'], checked: false })).toBe('[2] select unchecked options=["A","B"]');
    expect(
      describeElement({ n: 4, tag: 'input', type: 'text', label: 'Tarih', placeholder: 'gg.aa.yyyy', readonly: true, context: 'form "Filtre"', frame: 'content', covered: true }),
    ).toBe('[4] input type=text label="Tarih" placeholder="gg.aa.yyyy" read-only in form "Filtre" [frame content] (covered by another element)');
    expect(describeElement({ n: 9, tag: 'div', role: 'combobox', text: 'Şirket türü', expanded: false, popup: 'listbox' })).toBe('[9] div role=combobox "Şirket türü" collapsed opens a listbox');
  });

  it('tells the model what an action changed', () => {
    const before: Snapshot = { url: 'https://a.example/', title: 'A', text: 'x', elements: [{ n: 1, tag: 'div', role: 'combobox', text: 'Type', expanded: false }] };
    const opened: Snapshot = {
      ...before,
      elements: [
        { n: 1, tag: 'div', role: 'combobox', text: 'Type', expanded: true },
        { n: 2, tag: 'li', role: 'option', text: 'Ltd' },
        { n: 3, tag: 'li', role: 'option', text: 'AŞ' },
      ],
    };
    expect(describeChange(before, opened)).toBe('2 elements appeared: [2] "Ltd", [3] "AŞ"; [1] "Type" is now expanded');
    expect(describeChange(before, before)).toBe('nothing visible changed');
    expect(describeChange(before, { ...before, url: 'https://a.example/list', title: 'List' })).toBe('the page changed to https://a.example/list ("List")');
    expect(describeChange(before, { ...before, dialog: 'Confirm' })).toBe('a dialog opened: "Confirm"');
    expect(describeChange(null, before)).toBe('');
  });

  it('recognises a provider refusing pictures', () => {
    expect(refusesPictures('The AI service answered 400: Image input is not supported by this model')).toBe(true);
    expect(refusesPictures('The AI service answered 400: messages[1].content: expected string')).toBe(true);
    expect(refusesPictures('The AI service answered 401: Invalid API key')).toBe(false);
  });
});
