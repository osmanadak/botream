import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_NAMESPACE, CAPTURE_EVENTS, type CapturedDesktopElement, type CapturedWebElement } from '@task1/shared';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];

const ELEMENT: CapturedWebElement = {
  selector: '#submit',
  css: '#submit',
  xpath: '//*[@id="submit"]',
  tagName: 'button',
  text: 'Send',
  url: 'https://example.com/form',
  pageTitle: 'Order form',
};

beforeAll(async () => {
  app = await createTestApp();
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
  token = (await login(app, 'developer')).body.accessToken;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

type StartHandler = (socket: Socket, captureId: string, ack: (reply: unknown) => void) => void;

function connectAgent(name: string, onStart: StartHandler): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(CAPTURE_EVENTS.webStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => onStart(socket, payload.captureId, ack));
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function capture(payload: object = {}) {
  return app.inject({ method: 'POST', url: '/api/captures/web', headers: bearer(token), payload });
}

const DESKTOP_ELEMENT: CapturedDesktopElement = {
  by: 'automationid',
  target: 'num7Button',
  automationId: 'num7Button',
  name: 'Seven',
  className: 'Button',
  controlType: 'Button',
  window: { title: 'Calculator', path: null, processName: 'ApplicationFrameHost' },
};

describe('desktop element capture', () => {
  it('returns the element picked with the desktop picker', async () => {
    const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
      auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-desktop'.padEnd(24, '0'), name: 'Desk' },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    socket.on(CAPTURE_EVENTS.desktopStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => {
      ack({ accepted: true });
      // A web result with the same id must not complete a desktop capture.
      socket.emit(CAPTURE_EVENTS.webResult, { captureId: payload.captureId, status: 'captured', element: ELEMENT });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.desktopResult, { captureId: payload.captureId, status: 'captured', element: DESKTOP_ELEMENT, message: null }), 50);
    });
    await new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(undefined));
      socket.once('connect_error', reject);
    });
    const response = await app.inject({ method: 'POST', url: '/api/captures/desktop', headers: bearer(token), payload: {} });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element: DESKTOP_ELEMENT });
  });
});
describe('web element capture', () => {
  it('returns the element the user picked on the agent', async () => {
    await connectAgent('Picker', (socket, captureId, ack) => {
      ack({ accepted: true });
      // .NET agents send null for absent fields.
      setTimeout(() => socket.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'captured', element: ELEMENT, message: null }), 50);
    });
    const response = await capture();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element: ELEMENT });
  });

  it('passes on cancellation in the browser', async () => {
    await connectAgent('Picker', (socket, captureId, ack) => {
      ack({ accepted: true });
      socket.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'cancelled', message: 'Cancelled with Esc' });
    });
    expect((await capture()).json()).toEqual({ status: 'cancelled', message: 'Cancelled with Esc' });
  });

  it('reports why the agent cannot capture', async () => {
    await connectAgent('Service', (_socket, _captureId, ack) => ack({ accepted: false, reason: 'The Task1 Chrome extension is not connected' }));
    const response = await capture();
    expect(response.statusCode).toBe(409);
    expect(response.json<{ message: string }>().message).toBe('The Task1 Chrome extension is not connected');
  });

  it('needs exactly one online agent unless one is chosen', async () => {
    expect((await capture()).json<{ message: string }>().message).toBe('No agent is online');
    await connectAgent('A', () => undefined);
    await connectAgent('B', () => undefined);
    expect((await capture()).json<{ message: string }>().message).toMatch(/^Several agents are online/);
  });

  it('ignores results from another agent', async () => {
    let captureId = '';
    const owner = await connectAgent('Owner', (_socket, id, ack) => {
      captureId = id;
      ack({ accepted: true });
    });
    const intruder = await connectAgent('Intruder', () => undefined);
    const agents = (await app.inject({ method: 'GET', url: '/api/agents', headers: bearer(token) })).json<{ id: number; name: string }[]>();
    const pending = capture({ agentId: agents.find((agent) => agent.name === 'Owner')!.id });
    await new Promise((resolve) => setTimeout(resolve, 100));
    intruder.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'captured', element: { ...ELEMENT, selector: '#evil' } });
    owner.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'captured', element: ELEMENT });
    expect((await pending).json<{ element: CapturedWebElement }>().element.selector).toBe('#submit');
  });
});
