import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  MONITOR_EVENTS,
  MONITOR_NAMESPACE,
  VARIABLE_SYNTAX_VERSION,
  type AgentDto,
  type Command,
  type DebugState,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type ExecutionLogDto,
  type TaskDetailDto,
} from '@botream/shared';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];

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

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

/** A fake agent; `onExecute` decides what it does with a task (default: complete it). */
function connectAgent(
  name: string,
  onExecute: (socket: Socket, payload: ExecuteTaskPayload) => void = complete,
  authToken = TEST_AGENT_TOKEN,
  capabilities?: string[],
): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: {
      token: authToken,
      machineKey: `machine-key-of-${name}`.padEnd(24, '0'),
      name,
      machineName: 'TEST-PC',
      agentVersion: '1.0.0',
      ...(capabilities ? { capabilities } : {}),
    },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    onExecute(socket, payload);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function complete(socket: Socket, payload: ExecuteTaskPayload): void {
  const { executionId } = payload;
  void (async () => {
    await socket.emitWithAck(AGENT_EVENTS.status, { executionId, status: 'Running' });
    await socket.emitWithAck(AGENT_EVENTS.log, {
      executionId,
      entries: [{ timestamp: new Date().toISOString(), level: 'Info', message: `Ran ${payload.commands.length} commands`, line: 1, commandType: 'log' }],
    });
    await socket.emitWithAck(AGENT_EVENTS.complete, { executionId, status: 'Completed', outputs: { total: 42 } });
    // The test may already have ended and disconnected the socket.
  })().catch(() => undefined);
}

async function createSavedTask(name: string, commands: Command[]): Promise<TaskDetailDto> {
  const created = await call('POST', '/api/tasks', { name });
  const task = created.json<TaskDetailDto>();
  const saved = await call('POST', `/api/tasks/${task.id}/versions`, { commands, baseVersionNumber: null });
  expect(saved.statusCode).toBe(201);
  return saved.json<TaskDetailDto>();
}

async function waitForStatus(id: string, status: ExecutionDto['status']): Promise<ExecutionDto> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const execution = (await call('GET', `/api/executions/${id}`)).json<ExecutionDto>();
    if (execution.status === status) return execution;
    await sleep(50);
  }
  throw new Error(`Execution ${id} never reached ${status}`);
}

const LOG_ONLY: Command[] = [{ id: 'a', type: 'log', params: { message: 'hello' } }];

describe('agents and executions', () => {
  it('dispatches a task with its runtask dependencies and records logs and outputs', async () => {
    await createSavedTask('Child', LOG_ONLY);
    const parent = await createSavedTask('Parent', [{ id: 'r', type: 'runtask', params: { name: 'Child' } }]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent('Robot-1', (socket, payload) => {
      received = payload;
      complete(socket, payload);
    });

    const agents = (await call('GET', '/api/agents')).json<AgentDto[]>();
    expect(agents).toMatchObject([{ name: 'Robot-1', status: 'Online', machineName: 'TEST-PC' }]);

    const started = await call('POST', '/api/executions', { taskId: parent.id, inputs: { orderId: '7' } });
    expect(started.statusCode).toBe(201);
    const execution = await waitForStatus(started.json<ExecutionDto>().id, 'Completed');

    expect(received?.taskName).toBe('Parent');
    expect(received?.inputs).toEqual({ orderId: '7' });
    expect(received?.commands[0]?.line).toBe(1);
    expect(received?.tasks.map((task) => task.name)).toEqual(['Child']);
    expect(execution).toMatchObject({ agentName: 'Robot-1', outputs: { total: 42 }, triggeredBy: 'developer' });
    expect(execution.durationMs).toBeGreaterThanOrEqual(0);

    const logs = (await call('GET', `/api/executions/${execution.id}/logs`)).json<ExecutionLogDto[]>();
    expect(logs).toMatchObject([{ level: 'Info', message: 'Ran 1 commands', lineNumber: 1, commandType: 'log' }]);
  });

  it('sends the pictures image commands look for with the task', async () => {
    const id = '4f1d2c3b-aaaa-4bbb-8ccc-123456789abc';
    await app.prisma.captureImage.create({ data: { id, contentType: 'image/png', data: Buffer.from([1, 2, 3]), width: 3, height: 1, highlightX: 0, highlightY: 0, highlightWidth: 3, highlightHeight: 1 } });
    await createSavedTask('Clicker', [{ id: 'a', type: 'image', params: { action: 'click', image: id } }]);
    const parent = await createSavedTask('Calls clicker', [
      { id: 'b', type: 'image', params: { action: 'exists', image: 'C:\\Pictures\\logo.png', output: 'x' } },
      { id: 'c', type: 'runtask', params: { name: 'Clicker' } },
    ]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent('Robot-I', (socket, payload) => {
      received = payload;
      complete(socket, payload);
    }, TEST_AGENT_TOKEN, ['enclosed-variables']);
    const started = await call('POST', '/api/executions', { taskId: parent.id });
    await waitForStatus(started.json<ExecutionDto>().id, 'Completed');
    // Pictures of called tasks too; a file path stays on the agent.
    expect(received?.images).toEqual([{ id, contentType: 'image/png', data: Buffer.from([1, 2, 3]).toString('base64') }]);
    await app.prisma.captureImage.delete({ where: { id } });
  });

  it('sends the global values with the task, as they are when the run starts', async () => {
    await call('POST', '/api/global-values', { name: 'Limit', type: 'number', value: '10' });
    await call('POST', '/api/global-values', { name: 'Folder', type: 'string', value: 'C:\\In' });
    const task = await createSavedTask('Uses globals', [{ id: 'a', type: 'log', params: { message: '$Global.Folder$' } }]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent('Robot-G', (socket, payload) => {
      received = payload;
      complete(socket, payload);
    }, TEST_AGENT_TOKEN, ['enclosed-variables']);

    const started = await call('POST', '/api/executions', { taskId: task.id });
    await waitForStatus(started.json<ExecutionDto>().id, 'Completed');
    expect(received?.globals).toEqual([
      { name: 'Folder', type: 'string', value: 'C:\\In' },
      { name: 'Limit', type: 'number', value: '10' },
    ]);
  });

  it('keeps why a run failed: the line, the variables and the screen picture', async () => {
    const task = await createSavedTask('Breaks', LOG_ONLY);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    await connectAgent('Robot-F', (socket, payload) => {
      void (async () => {
        await socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
        await socket.emitWithAck(AGENT_EVENTS.complete, {
          executionId: payload.executionId,
          status: 'Failed',
          error: {
            message: 'Element not found',
            line: 1,
            commandType: 'capture',
            type: 'System',
            variables: { orderNo: 'A-17', items: [1, 2] },
            screenshot: { contentType: 'image/jpeg', width: 16, height: 9, data: jpeg.toString('base64') },
          },
        });
      })().catch(() => undefined);
    });

    const started = await call('POST', '/api/executions', { taskId: task.id });
    const execution = await waitForStatus(started.json<ExecutionDto>().id, 'Failed');
    expect(execution).toMatchObject({ errorMessage: 'Line 1: Element not found', hasFailureDetails: true });

    const failure = await call('GET', `/api/executions/${execution.id}/failure`);
    expect(failure.json()).toEqual({ line: 1, commandType: 'capture', errorType: 'System', variables: { orderNo: 'A-17', items: [1, 2] }, screenshot: { width: 16, height: 9 }, analysis: null });

    const picture = await call('GET', `/api/executions/${execution.id}/failure/screenshot`);
    expect(picture.statusCode).toBe(200);
    expect(picture.headers['content-type']).toBe('image/jpeg');
    expect(picture.rawPayload.equals(jpeg)).toBe(true);

    // A Runner who did not start the run cannot see its details either.
    token = (await login(app, 'runner')).body.accessToken;
    expect((await call('GET', `/api/executions/${execution.id}/failure`)).statusCode).toBe(404);
  });

  it('a failure without details (older agents) has none to fetch', async () => {
    const task = await createSavedTask('Plain failure', LOG_ONLY);
    await connectAgent('Robot-O', (socket, payload) => {
      void socket.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Failed', error: { message: 'boom' } }).catch(() => undefined);
    });
    const started = await call('POST', '/api/executions', { taskId: task.id });
    const execution = await waitForStatus(started.json<ExecutionDto>().id, 'Failed');
    expect(execution).toMatchObject({ errorMessage: 'boom', hasFailureDetails: false });
    expect((await call('GET', `/api/executions/${execution.id}/failure`)).json()).toBeNull();
    expect((await call('GET', `/api/executions/${execution.id}/failure/screenshot`)).statusCode).toBe(404);
  });

  it('keeps disabled commands in the task but does not send them to the agent', async () => {
    const task = await createSavedTask('WithDisabled', [
      { id: 'a', type: 'log', params: { message: 'runs' } },
      // Disabled commands are not validated (delay without seconds) and their runtask target is not needed.
      { id: 'b', type: 'delay', params: {}, disabled: true },
      { id: 'c', type: 'runtask', params: { name: 'Missing' }, disabled: true },
      { id: 'd', type: 'log', params: { message: 'also runs' } },
    ]);
    expect(task.commands.map((command) => command.disabled ?? false)).toEqual([false, true, true, false]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent('Robot-D', (socket, payload) => {
      received = payload;
      complete(socket, payload);
    });

    const started = await call('POST', '/api/executions', { taskId: task.id });
    expect(started.statusCode).toBe(201);
    await waitForStatus(started.json<ExecutionDto>().id, 'Completed');
    expect(received?.commands.map((command) => [command.id, command.line])).toEqual([
      ['a', 1],
      ['d', 4],
    ]);
    expect(received?.tasks).toEqual([]);
  });

  it('pauses and resumes runs from the web app, and lets a task stop, pause or resume the runs of another', async () => {
    const target = await createSavedTask('Target', LOG_ONLY);
    const controller = await createSavedTask('Controller', LOG_ONLY);
    const running = (socket: Socket, payload: ExecuteTaskPayload) => {
      void socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' }).catch(() => undefined);
    };
    const received: string[] = [];
    const robotA = await connectAgent('Robot-A', running);
    for (const event of [AGENT_EVENTS.pause, AGENT_EVENTS.resume, AGENT_EVENTS.cancel]) {
      robotA.on(event, (payload: { executionId: string }, ack: (reply: unknown) => void) => {
        received.push(`${event} ${payload.executionId}`);
        ack({ accepted: true });
      });
    }
    const run = await waitForStatus((await call('POST', '/api/executions', { taskId: target.id })).json<ExecutionDto>().id, 'Running');
    expect(run).toMatchObject({ agentName: 'Robot-A', paused: false, pauseMessage: null });

    // From the web app: the agent is asked, and the run counts as paused once the agent says so.
    expect((await call('POST', `/api/executions/${run.id}/pause`)).statusCode).toBe(200);
    expect(received).toEqual([`${AGENT_EVENTS.pause} ${run.id}`]);
    await robotA.emitWithAck(AGENT_EVENTS.paused, { executionId: run.id, paused: true, message: 'Check the invoice' });
    expect((await call('GET', `/api/executions/${run.id}`)).json<ExecutionDto>()).toMatchObject({ paused: true, pauseMessage: 'Check the invoice' });
    expect((await call('POST', `/api/executions/${run.id}/pause`)).statusCode).toBe(409);
    const list = (await call('GET', '/api/executions')).json<{ items: ExecutionDto[] }>();
    expect(list.items.find((item) => item.id === run.id)?.paused).toBe(true);

    // Another task's run (on another agent) controls it by name.
    const robotB = await connectAgent('Robot-B', running);
    const controlling = await waitForStatus((await call('POST', '/api/executions', { taskId: controller.id })).json<ExecutionDto>().id, 'Running');
    expect(controlling.agentName).toBe('Robot-B');
    const control = (action: string, task = 'Target') => robotB.emitWithAck(AGENT_EVENTS.control, { executionId: controlling.id, action, task }) as Promise<unknown>;

    expect(await control('resume')).toEqual({ ok: true, count: 1 });
    await robotA.emitWithAck(AGENT_EVENTS.paused, { executionId: run.id, paused: false });
    expect((await call('GET', `/api/executions/${run.id}`)).json<ExecutionDto>().paused).toBe(false);
    // Nothing paused any more: nothing to resume.
    expect(await control('resume')).toEqual({ ok: true, count: 0 });
    expect(await control('stop')).toEqual({ ok: true, count: 1 });
    expect(received).toEqual([`${AGENT_EVENTS.pause} ${run.id}`, `${AGENT_EVENTS.resume} ${run.id}`, `${AGENT_EVENTS.cancel} ${run.id}`]);
    // The calling run itself is left alone.
    expect(await control('stop', 'Controller')).toEqual({ ok: true, count: 0 });
    expect(await control('pause', 'Nothing like this')).toMatchObject({ ok: false, reason: "No task named 'Nothing like this'" });
  });

  it.each([
    ['an agent that knows $name$', ['enclosed-variables'], 'Total: $total$', VARIABLE_SYNTAX_VERSION],
    ['an older agent', undefined, 'Total: $total', undefined],
  ])('sends variable references in the syntax of %s', async (_, capabilities, message, syntax) => {
    const task = await createSavedTask(`Syntax ${String(syntax)}`, [
      { id: 'a', type: 'set', params: { name: 'total', type: 'number', value: '5' } },
      { id: 'b', type: 'log', params: { message: 'Total: $total$' } },
    ]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent(
      `Robot-S${String(syntax)}`,
      (socket, payload) => {
        received = payload;
        complete(socket, payload);
      },
      TEST_AGENT_TOKEN,
      capabilities,
    );

    const started = await call('POST', '/api/executions', { taskId: task.id });
    await waitForStatus(started.json<ExecutionDto>().id, 'Completed');
    expect(received?.commands[1]?.params.message).toBe(message);
    expect(received?.variableSyntax).toBe(syntax);
  });

  it('runs the local copy from the editor, with the local copies of the tasks it calls', async () => {
    const child = await createSavedTask('LocalChild', LOG_ONLY);
    const parent = await createSavedTask('LocalParent', [{ id: 'r', type: 'runtask', params: { name: 'LocalChild' } }]);
    // Both are still pulled (the API save keeps them pulled): change the child locally only.
    await call('PUT', `/api/tasks/${child.id}/draft`, { commands: [{ id: 'a', type: 'log', params: { message: 'local change' } }] });
    const draftOnly = (await call('POST', '/api/tasks', { name: 'NeverPushed' })).json<TaskDetailDto>();
    const received: ExecuteTaskPayload[] = [];
    await connectAgent('Robot-L', (socket, payload) => {
      received.push(payload);
      complete(socket, payload);
    });

    const local = await call('POST', '/api/executions', { taskId: parent.id, workspace: 'local' });
    expect(local.statusCode).toBe(201);
    const localRun = await waitForStatus(local.json<ExecutionDto>().id, 'Completed');
    expect(localRun).toMatchObject({ local: true, versionNumber: 1 });
    expect(received[0]?.tasks[0]?.commands[0]?.params.message).toBe('local change');

    const pub = await call('POST', '/api/executions', { taskId: parent.id });
    expect((await waitForStatus(pub.json<ExecutionDto>().id, 'Completed')).local).toBe(false);
    expect(received[1]?.tasks[0]?.commands[0]?.params.message).toBe('hello');

    // A task never pushed runs only locally.
    expect((await call('POST', '/api/executions', { taskId: draftOnly.id })).statusCode).toBe(400);

    // Its test runs do not keep it from being deleted: they go with it.
    const testRun = await call('POST', '/api/executions', { taskId: draftOnly.id, workspace: 'local' });
    await waitForStatus(testRun.json<ExecutionDto>().id, 'Completed');
    expect((await call('DELETE', `/api/tasks/${draftOnly.id}`)).statusCode).toBe(204);
    expect(await app.prisma.execution.count({ where: { taskId: draftOnly.id } })).toBe(0);
    // The history of a public task still protects it.
    expect((await call('DELETE', `/api/tasks/${parent.id}`)).statusCode).toBe(409);
  });

  it('resolves runtask names per folder and sends the called tasks under their path', async () => {
    const finance = (await call('POST', '/api/folders', { name: 'Finance' })).json<{ id: number }>();
    const hr = (await call('POST', '/api/folders', { name: 'HR' })).json<{ id: number }>();
    const save = async (name: string, folderId: number, commands: Command[]) => {
      const task = (await call('POST', '/api/tasks', { name, folderId })).json<TaskDetailDto>();
      expect((await call('POST', `/api/tasks/${task.id}/versions`, { commands, baseVersionNumber: null })).statusCode).toBe(201);
      return task;
    };
    await save('Child', finance.id, [{ id: 'f', type: 'log', params: { message: 'finance child' } }]);
    await save('Child', hr.id, [{ id: 'h', type: 'log', params: { message: 'hr child' } }]);
    // A plain name means the task in the caller's folder; a path names any.
    const parent = await save('Parent', finance.id, [
      { id: 'a', type: 'runtask', params: { name: 'Child' } },
      { id: 'b', type: 'runtask', params: { name: 'HR/Child' } },
    ]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent('Robot-R', (socket, payload) => {
      received = payload;
      complete(socket, payload);
    });

    const started = await call('POST', '/api/executions', { taskId: parent.id });
    expect(started.statusCode).toBe(201);
    await waitForStatus(started.json<ExecutionDto>().id, 'Completed');
    expect(received?.commands.map((command) => command.params.name)).toEqual(['Finance/Child', 'HR/Child']);
    expect(Object.fromEntries((received?.tasks ?? []).map((task) => [task.name, task.commands[0]?.params.message]))).toEqual({
      'Finance/Child': 'finance child',
      'HR/Child': 'hr child',
    });

    // From a third folder a plain name is ambiguous.
    const other = (await call('POST', '/api/folders', { name: 'Other' })).json<{ id: number }>();
    const caller = await save('Caller', other.id, [{ id: 'c', type: 'runtask', params: { name: 'Child' } }]);
    const ambiguous = await call('POST', '/api/executions', { taskId: caller.id });
    expect(ambiguous.statusCode).toBe(400);
    expect(ambiguous.json().message).toContain('Several tasks are named');
  });

  it('runs from a main-level command: earlier commands are skipped, declarations kept', async () => {
    const task = await createSavedTask('From here', [
      { id: 'a', type: 'set', params: { name: 'total', type: 'number', value: '1' } },
      { id: 'b', type: 'log', params: { message: 'before' } },
      { id: 'c', type: 'if', params: { condition: '$total$ > 0' }, body: [{ id: 'd', type: 'log', params: { message: 'inside' } }] },
      { id: 'e', type: 'log', params: { message: 'after' } },
    ]);
    let received: ExecuteTaskPayload | undefined;
    await connectAgent('Robot-F', (socket, payload) => {
      received = payload;
      complete(socket, payload);
    });

    const started = await call('POST', '/api/executions', { taskId: task.id, startAt: 'c' });
    expect(started.statusCode).toBe(201);
    await waitForStatus(started.json<ExecutionDto>().id, 'Completed');
    expect(received?.commands.map((command) => [command.id, command.line])).toEqual([
      ['a', 1],
      ['c', 3],
      ['e', 6],
    ]);

    const nested = await call('POST', '/api/executions', { taskId: task.id, startAt: 'd' });
    expect(nested.statusCode).toBe(400);
    expect(nested.json().message).toContain('main level');
  });

  it('streams status changes to subscribed monitors', async () => {
    const task = await createSavedTask('Watched', LOG_ONLY);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await connectAgent('Robot-2', (socket, payload) => void gate.then(() => complete(socket, payload)));

    const started = (await call('POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    const monitor = io(`${baseUrl}${MONITOR_NAMESPACE}`, { auth: { token }, transports: ['websocket'], reconnection: false });
    sockets.push(monitor);
    const statuses: string[] = [];
    const logs: unknown[] = [];
    monitor.on(MONITOR_EVENTS.status, (execution: ExecutionDto) => statuses.push(execution.status));
    monitor.on(MONITOR_EVENTS.log, (batch: unknown) => logs.push(batch));
    expect(await monitor.emitWithAck(MONITOR_EVENTS.subscribe, started.id)).toEqual({ ok: true });

    release();
    await waitForStatus(started.id, 'Completed');
    await sleep(50);
    expect(statuses).toEqual(['Running', 'Completed']);
    expect(logs).toHaveLength(1);
  });

  it('fails the execution when the agent disconnects mid-run', async () => {
    const task = await createSavedTask('Unlucky', LOG_ONLY);
    await connectAgent('Robot-3', (socket, payload) => {
      void socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' }).then(() => socket.disconnect(), () => undefined);
    });
    const started = (await call('POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    const failed = await waitForStatus(started.id, 'Failed');
    expect(failed.errorMessage).toContain('disconnected');
  });

  it('refuses to run without a free agent, and busy agents', async () => {
    const task = await createSavedTask('Lonely', LOG_ONLY);
    const noAgent = await call('POST', '/api/executions', { taskId: task.id });
    expect(noAgent.statusCode).toBe(409);
    expect(noAgent.json<{ message: string }>().message).toBe('No agent is online');

    await connectAgent('Robot-4', () => undefined); // accepts but never finishes
    expect((await call('POST', '/api/executions', { taskId: task.id })).statusCode).toBe(201);
    const busy = await call('POST', '/api/executions', { taskId: task.id });
    expect(busy.statusCode).toBe(409);
    expect(busy.json<{ message: string }>().message).toBe('All online agents are busy');
  });

  it('cancels through the agent', async () => {
    const task = await createSavedTask('Long', LOG_ONLY);
    const agent = await connectAgent('Robot-5', () => undefined);
    agent.on(AGENT_EVENTS.cancel, (payload: { executionId: string }, ack: (reply: unknown) => void) => {
      ack({ accepted: true });
      void agent.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Cancelled' }).catch(() => undefined);
    });
    const started = (await call('POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    expect((await call('POST', `/api/executions/${started.id}/cancel`)).statusCode).toBe(200);
    await waitForStatus(started.id, 'Cancelled');
  });

  it('debugs: maps breakpoints, relays stops to the IDE and the IDE commands to the agent', async () => {
    const task = await createSavedTask('Debugged', [
      { id: 'a', type: 'log', params: { message: 'one' } },
      { id: 's', type: 'step', params: { description: 'Group' }, body: [{ id: 'b', type: 'log', params: { message: 'two' } }] },
      { id: 'c', type: 'log', params: { message: 'off' }, disabled: true },
    ]);
    let received: ExecuteTaskPayload | undefined;
    const commands: unknown[] = [];
    const agent = await connectAgent('Robot-Debug', (_socket, payload) => (received = payload));
    agent.on(AGENT_EVENTS.debug, (command: { run?: { commands: { params: { message?: string } }[] } }, ack: (reply: unknown) => void) => {
      commands.push(command);
      // Run this block now: a log that says "fail" fails, like a block with a wrong selector.
      if (command.run) ack(command.run.commands.some((block) => block.params.message === 'fail') ? { ok: false, error: 'Element not found' } : { ok: true, commands: command.run.commands.length });
      else ack({ accepted: true });
    });

    const started = await call('POST', '/api/executions', { taskId: task.id, debug: { breakpoints: ['s', 'c', 'unknown'] } });
    expect(started.statusCode).toBe(201);
    const { id } = started.json<ExecutionDto>();
    await sleep(50);
    // The breakpoint on the step moves to its first command; disabled and unknown ones are dropped.
    expect(received?.debug).toEqual({ breakpoints: ['b'], pauseOnError: true });

    const monitor = io(`${baseUrl}${MONITOR_NAMESPACE}`, { auth: { token }, transports: ['websocket'], reconnection: false });
    sockets.push(monitor);
    const states: DebugState[] = [];
    monitor.on(MONITOR_EVENTS.debug, (state: DebugState) => states.push(state));
    expect(await monitor.emitWithAck(MONITOR_EVENTS.subscribe, id)).toEqual({ ok: true });

    const stop: DebugState = { executionId: id, state: 'Paused', reason: 'breakpoint', commandId: 'b', line: 3, commandType: 'log', variables: { total: 5 } };
    await agent.emitWithAck(AGENT_EVENTS.debugState, stop);
    await sleep(50);
    expect(states).toEqual([stop]);

    // An IDE that opens later sees where the run stopped.
    const late = io(`${baseUrl}${MONITOR_NAMESPACE}`, { auth: { token }, transports: ['websocket'], reconnection: false });
    sockets.push(late);
    const lateStates: DebugState[] = [];
    late.on(MONITOR_EVENTS.debug, (state: DebugState) => lateStates.push(state));
    await late.emitWithAck(MONITOR_EVENTS.subscribe, id);
    await sleep(50);
    expect(lateStates).toEqual([stop]);

    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, action: 'stepOver' })).toEqual({ ok: true });
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, breakpoints: [] })).toEqual({ ok: true });
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id })).toMatchObject({ ok: false });
    // Breakpoints toggled during the run are mapped like those of the start.
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, breakpoints: ['s', 'c', 'a'] })).toEqual({ ok: true });
    // Blocks run in the stopped run (as the editor has them, saved or not), with the agent's answer.
    const block = { id: 'x', type: 'log', params: { message: 'try $total$' } };
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, run: { commands: [block] } })).toEqual({ ok: true });
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, run: { commands: [{ ...block, params: { message: 'fail' } }] } })).toEqual({
      ok: false,
      message: 'Element not found',
    });
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, run: { commands: [] } })).toMatchObject({ ok: false });
    expect(commands.slice(0, 3)).toEqual([
      { executionId: id, action: 'stepOver' },
      { executionId: id, breakpoints: [] },
      { executionId: id, breakpoints: ['a', 'b'] },
    ]);
    // In the variable syntax this (older-style) test agent knows, like the run itself.
    expect(commands[3]).toMatchObject({ executionId: id, run: { commands: [{ ...block, params: { message: 'try $total' } }] } });

    // Once finished, the run cannot be controlled any more.
    await agent.emitWithAck(AGENT_EVENTS.complete, { executionId: id, status: 'Completed' });
    expect(await monitor.emitWithAck(MONITOR_EVENTS.debugCommand, { executionId: id, action: 'continue' })).toMatchObject({
      ok: false,
      message: 'The execution is not being debugged (it may have finished)',
    });
  });

  it('lets only Admins and Developers debug', async () => {
    const task = await createSavedTask('NoDebug', LOG_ONLY);
    await connectAgent('Robot-R', complete);
    token = (await login(app, 'runner')).body.accessToken;
    const response = await call('POST', '/api/executions', { taskId: task.id, debug: { breakpoints: [] } });
    expect(response.statusCode).toBe(403);
    // Plain runs stay allowed.
    expect((await call('POST', '/api/executions', { taskId: task.id })).statusCode).toBe(201);
  });

  it('rejects agents with a wrong token and unsaved tasks', async () => {
    await expect(connectAgent('Intruder', complete, 'wrong-token')).rejects.toThrow('Invalid agent credentials');
    const draft = (await call('POST', '/api/tasks', { name: 'Draft' })).json<TaskDetailDto>();
    const response = await call('POST', '/api/executions', { taskId: draft.id });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ message: string }>().message).toBe('Push the task before running it');
  });
});
