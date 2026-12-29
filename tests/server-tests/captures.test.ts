import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_NAMESPACE, CAPTURE_EVENTS, type CapturedDesktopElement, type CapturedRegion, type CapturedWebElement } from '@botream/shared';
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

/**
 * The fake agents are robots (they report no mode); people who edit tasks capture on a robot only
 * when it allows capture (the rules themselves are tested in 'who may capture').
 */
function allowCapture(): Promise<unknown> {
  return app.prisma.agent.updateMany({ data: { allowCapture: true } });
}

type StartHandler = (socket: Socket, captureId: string, ack: (reply: unknown) => void, payload: Record<string, unknown>) => void;

function connectAgent(name: string, onStart: StartHandler): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(CAPTURE_EVENTS.webStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => onStart(socket, payload.captureId, ack, payload));
  return new Promise((resolve, reject) => {
    socket.once('connect', () => void allowCapture().then(() => resolve(socket)));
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
      socket.once('connect', () => void allowCapture().then(() => resolve(undefined)));
      socket.once('connect_error', reject);
    });
    const response = await app.inject({ method: 'POST', url: '/api/captures/desktop', headers: bearer(token), payload: {} });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element: DESKTOP_ELEMENT });
  });
});

describe('screen area capture', () => {
  it('returns the marked area, relative to the command window', async () => {
    const region: CapturedRegion = {
      x: 10,
      y: 40,
      width: 300,
      height: 200,
      screen: { x: 110, y: 140, width: 300, height: 200 },
      window: { title: 'ERP', path: 'C:\\Apps\\erp.exe', processName: 'erp' },
      windowSource: 'command',
    };
    const starts: unknown[] = [];
    const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
      auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-region'.padEnd(24, '0'), name: 'Area' },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    socket.on(CAPTURE_EVENTS.regionStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => {
      starts.push(payload);
      ack({ accepted: true });
      // A desktop result with the same id must not complete an area capture.
      socket.emit(CAPTURE_EVENTS.desktopResult, { captureId: payload.captureId, status: 'captured', element: DESKTOP_ELEMENT });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.regionResult, { captureId: payload.captureId, status: 'captured', region, message: null }), 50);
    });
    await new Promise((resolve, reject) => {
      socket.once('connect', () => void allowCapture().then(() => resolve(undefined)));
      socket.once('connect_error', reject);
    });

    const response = await app.inject({ method: 'POST', url: '/api/captures/region', headers: bearer(token), payload: { window: { path: 'erp.exe' } } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element: region });
    expect(starts).toMatchObject([{ window: { path: 'erp.exe' } }]);
  });

  it('keeps a picture of the area for image commands and returns its id instead', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const region: CapturedRegion = { x: 5, y: 6, width: 40, height: 20, screen: { x: 5, y: 6, width: 40, height: 20 }, window: null, windowSource: null };
    const starts: unknown[] = [];
    const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
      auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-picture'.padEnd(24, '0'), name: 'Picture' },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    socket.on(CAPTURE_EVENTS.regionStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => {
      starts.push(payload);
      ack({ accepted: true });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.regionResult, { captureId: payload.captureId, status: 'captured', region: { ...region, picture: `data:image/png;base64,${png.toString('base64')}` } }), 50);
    });
    await new Promise((resolve, reject) => {
      socket.once('connect', () => void allowCapture().then(() => resolve(undefined)));
      socket.once('connect_error', reject);
    });

    const response = await app.inject({ method: 'POST', url: '/api/captures/region', headers: bearer(token), payload: { picture: true } });
    const { element } = response.json<{ element: CapturedRegion }>();
    expect(starts).toMatchObject([{ picture: true }]);
    expect(element).toMatchObject({ width: 40, height: 20, imageId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(element).not.toHaveProperty('picture');
    const stored = await app.inject({ method: 'GET', url: `/api/captures/images/${element.imageId!}`, headers: bearer(token) });
    expect(stored.headers['content-type']).toBe('image/png');
    expect(stored.rawPayload.equals(png)).toBe(true);
  });
});
describe('capture window and locator candidates', () => {
  it('forwards the window to bring to the front and returns every candidate', async () => {
    const element: CapturedWebElement = {
      ...ELEMENT,
      candidates: [
        { kind: 'id', label: 'Id (CSS)', selector: '#submit', unique: true },
        { kind: 'domxpath', label: 'DOM XPath', selector: '/html/body/form/button[2]', unique: true },
      ],
    };
    const starts: unknown[] = [];
    const socket = await connectAgent('Windowed', () => undefined);
    socket.off(CAPTURE_EVENTS.webStart);
    socket.on(CAPTURE_EVENTS.webStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => {
      starts.push(payload);
      ack({ accepted: true });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.webResult, { captureId: payload.captureId, status: 'captured', element }), 50);
    });

    const window = { title: 'Orders - Google Chrome', path: 'chrome.exe' };
    const response = await capture({ window });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element });
    expect(starts).toEqual([{ captureId: expect.any(String), window }]);

    // A --browser page: its address goes to the agent, which shows that tab.
    await capture({ browserUrl: 'https://shop.example/orders' });
    expect(starts[1]).toEqual({ captureId: expect.any(String), browserUrl: 'https://shop.example/orders' });
  });
});

describe('agent file browsing', () => {
  const LISTING = {
    path: 'C:\\Reports',
    parent: 'C:\\',
    truncated: false,
    entries: [
      { name: '2026', path: 'C:\\Reports\\2026', kind: 'folder', size: null, modified: '2026-09-01T10:00:00.0000000Z' },
      { name: 'invoice.xlsx', path: 'C:\\Reports\\invoice.xlsx', kind: 'file', size: 2048, modified: '2026-09-02T10:00:00.0000000Z' },
    ],
  };

  async function connectFileAgent(reply: (request: unknown) => unknown): Promise<unknown[]> {
    const requests: unknown[] = [];
    const socket = await connectAgent('Files', () => undefined);
    socket.on(CAPTURE_EVENTS.filesList, (request: unknown, ack: (reply: unknown) => void) => {
      requests.push(request);
      ack(reply(request));
    });
    return requests;
  }

  const listFiles = (query: string) => app.inject({ method: 'GET', url: `/api/captures/files?${query}`, headers: bearer(token) });

  it('returns the folder listed by the agent', async () => {
    const requests = await connectFileAgent(() => LISTING);
    const response = await listFiles('path=C%3A%5CReports&type=folder');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(LISTING);
    expect(requests).toEqual([{ path: 'C:\\Reports', type: 'folder' }]);
  });

  it('passes on why the agent cannot list the folder', async () => {
    await connectFileAgent(() => ({ reason: 'Folder not found: C:\\Nope' }));
    const response = await listFiles('path=C%3A%5CNope');
    expect(response.statusCode).toBe(409);
    expect(response.json().message).toBe('Folder not found: C:\\Nope');
  });

  it('needs an online agent', async () => {
    const response = await listFiles('');
    expect(response.statusCode).toBe(409);
    expect(response.json().message).toBe('No agent is online');
  });

  const pickPath = (payload: object) => app.inject({ method: 'POST', url: '/api/captures/path', headers: bearer(token), payload });

  it('returns the path chosen in the Windows dialog on the agent, or null when it was cancelled', async () => {
    const requests: unknown[] = [];
    let answer: unknown = { path: 'C:\\Shots\\error.png' };
    const socket = await connectAgent('Dialogs', () => undefined);
    socket.on(CAPTURE_EVENTS.pathPick, (request: unknown, ack: (reply: unknown) => void) => {
      requests.push(request);
      ack(answer);
    });

    const picked = await pickPath({ type: 'file', newFile: true, initialPath: 'C:\\Shots\\old.png' });
    expect(picked.statusCode).toBe(200);
    expect(picked.json()).toEqual({ path: 'C:\\Shots\\error.png' });
    expect(requests).toEqual([{ type: 'file', newFile: true, initialPath: 'C:\\Shots\\old.png' }]);

    answer = { path: null };
    expect((await pickPath({ type: 'folder' })).json()).toEqual({ path: null });
    expect(requests[1]).toEqual({ type: 'folder', newFile: false });

    answer = { reason: 'The Windows file dialog needs the Botream Agent tray app (the Windows service has no desktop)' };
    const refused = await pickPath({});
    expect(refused.statusCode).toBe(409);
    expect(refused.json().message).toContain('needs the Botream Agent tray app');
  });
});

describe('web recording', () => {
  it('starts a recording and returns the steps when the editor clicks Stop', async () => {
    const steps = [
      { action: 'open', url: 'https://example.com/form' },
      { action: 'settext', element: ELEMENT, value: 'Ali' },
      { action: 'settext', element: { ...ELEMENT, selector: '#pwd' }, value: '', secret: true },
      { action: 'click', element: ELEMENT, screenshot: { image: 'data:image/jpeg;base64,/9j/AAAA', width: 4, height: 3, highlight: { x: 1, y: 1, width: 2, height: 1 } } },
      { action: 'keys', element: ELEMENT, keys: '[CTRL+S]', at: 1791210463000 },
      // Desktop steps of the agent's recorder come with the browser's.
      {
        action: 'click',
        source: 'desktop',
        at: 1791210464000,
        window: { title: 'Untitled - Notepad', path: 'C:\\Windows\\notepad.exe', processName: 'notepad' },
        desktopElement: {
          by: 'automationid',
          target: '15',
          automationId: '15',
          name: 'Text Editor',
          className: 'Edit',
          controlType: 'Document',
          window: { title: 'Untitled - Notepad', path: 'C:\\Windows\\notepad.exe', processName: 'notepad' },
          candidates: [{ by: 'automationid', target: '15', unique: true }],
          properties: [{ name: 'controltype', value: 'Document', use: true }],
        },
      },
      { action: 'keys', source: 'desktop', at: 1791210465000, window: { title: 'Untitled - Notepad', path: null, processName: 'notepad' }, keys: 'Hello[ENTER]' },
    ];
    let started: { captureId: string; mode?: string } | undefined;
    const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
      auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-Recorder'.padEnd(24, '0'), name: 'Recorder' },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    socket.on(CAPTURE_EVENTS.webStart, (payload: { captureId: string; mode?: string }, ack: (reply: unknown) => void) => {
      started = payload;
      ack({ accepted: true });
    });
    // Stop in the editor reaches the agent, which answers with the steps so far.
    socket.on(CAPTURE_EVENTS.recordFinish, (payload: { captureId: string }) => {
      socket.emit(CAPTURE_EVENTS.webResult, { captureId: payload.captureId, status: 'recorded', steps, element: null, message: null });
    });
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    await allowCapture();

    const recording = app.inject({ method: 'POST', url: '/api/captures/record/web', headers: bearer(token), payload: {} });
    for (let attempt = 0; attempt < 50 && !started; attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started?.mode).toBe('record');
    const stop = await app.inject({ method: 'POST', url: '/api/captures/record/finish', headers: bearer(token), payload: {} });
    expect(stop.json()).toEqual({ stopped: true });
    const response = await recording;
    expect(response.statusCode).toBe(200);
    // A step's screenshot is stored like a capture's: the editor gets its id.
    const recorded = response.json() as { status: string; steps: Record<string, unknown>[] };
    const stored = recorded.steps[3]?.screenshot as { imageId: string };
    expect(stored).toEqual({ imageId: expect.any(String), width: 4, height: 3, highlight: { x: 1, y: 1, width: 2, height: 1 } });
    expect(recorded).toEqual({ status: 'recorded', steps: steps.map((step, index) => (index === 3 ? { ...step, screenshot: stored } : step)) });
    const image = await app.inject({ method: 'GET', url: `/api/captures/images/${stored.imageId}`, headers: bearer(token) });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');

    // Nothing runs any more.
    expect((await app.inject({ method: 'POST', url: '/api/captures/record/finish', headers: bearer(token), payload: {} })).json()).toEqual({ stopped: false });
  });
});

describe('web element capture', () => {
  it('asks for the browser windows too with auto and returns such an element as a browser window element', async () => {
    let started: Record<string, unknown> | undefined;
    await connectAgent('Picker', (socket, captureId, ack, payload) => {
      started = payload;
      ack({ accepted: true });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'captured', element: null, desktopElement: DESKTOP_ELEMENT, message: null }), 50);
    });
    const response = await capture({ technology: 'auto' });
    expect(started?.technology).toBe('auto');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element: { ...DESKTOP_ELEMENT, browserUi: true } });
  });

  it('asks for page elements only without a technology', async () => {
    let started: Record<string, unknown> | undefined;
    await connectAgent('Picker', (socket, captureId, ack, payload) => {
      started = payload;
      ack({ accepted: true });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'captured', element: ELEMENT }), 50);
    });
    expect((await capture({ technology: 'html' })).json()).toEqual({ status: 'captured', element: ELEMENT });
    expect(started).not.toHaveProperty('technology');
  });

  it('captures with the desktop picker for UI Automation', async () => {
    const socket = await connectAgent('Picker', (_socket, _captureId, ack) => ack({ accepted: false, reason: 'not the web picker' }));
    socket.on(CAPTURE_EVENTS.desktopStart, (payload: { captureId: string }, ack: (reply: unknown) => void) => {
      ack({ accepted: true });
      setTimeout(() => socket.emit(CAPTURE_EVENTS.desktopResult, { captureId: payload.captureId, status: 'captured', element: DESKTOP_ELEMENT }), 50);
    });
    const response = await capture({ technology: 'uia' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'captured', element: { ...DESKTOP_ELEMENT, browserUi: true } });
  });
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

  it('stores the screenshot and returns its id with the object properties', async () => {
    // A 1×1 PNG.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const properties = [
      { name: 'tag', value: 'button', use: true },
      { name: 'id', value: 'submit', use: true },
      { name: 'class', value: 'btn', use: false },
    ];
    await connectAgent('Picker', (socket, captureId, ack) => {
      ack({ accepted: true });
      const screenshot = { image: `data:image/png;base64,${png}`, width: 1, height: 1, highlight: { x: 0, y: 0, width: 1, height: 1 } };
      setTimeout(() => socket.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'captured', element: { ...ELEMENT, properties, screenshot } }), 50);
    });
    const response = await capture();
    const { element } = response.json<{ element: CapturedWebElement }>();
    expect(element.properties).toEqual(properties);
    expect(element.screenshot).toMatchObject({ width: 1, height: 1, highlight: { x: 0, y: 0, width: 1, height: 1 } });
    const imageId = element.screenshot!.imageId;

    const image = await app.inject({ method: 'GET', url: `/api/captures/images/${imageId}`, headers: bearer(token) });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.rawPayload.equals(Buffer.from(png, 'base64'))).toBe(true);
    const info = await app.inject({ method: 'GET', url: `/api/captures/images/${imageId}/info`, headers: bearer(token) });
    expect(info.json()).toMatchObject({ imageId, width: 1, height: 1, highlight: { width: 1, height: 1 } });
    const missing = await app.inject({ method: 'GET', url: `/api/captures/images/${crypto.randomUUID()}`, headers: bearer(token) });
    expect(missing.statusCode).toBe(404);
  });

  it('passes on cancellation in the browser', async () => {
    await connectAgent('Picker', (socket, captureId, ack) => {
      ack({ accepted: true });
      socket.emit(CAPTURE_EVENTS.webResult, { captureId, status: 'cancelled', message: 'Cancelled with Esc' });
    });
    expect((await capture()).json()).toEqual({ status: 'cancelled', message: 'Cancelled with Esc' });
  });

  it('reports why the agent cannot capture', async () => {
    await connectAgent('Service', (_socket, _captureId, ack) => ack({ accepted: false, reason: 'The Botream Chrome extension is not connected' }));
    const response = await capture();
    expect(response.statusCode).toBe(409);
    expect(response.json<{ message: string }>().message).toBe('The Botream Chrome extension is not connected');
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
