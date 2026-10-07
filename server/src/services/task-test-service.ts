import {
  testExpectationSchema,
  VALUELESS_TEST_OPERATORS,
  type Command,
  type ExecutionDto,
  type OutputExpectation,
  type SaveTaskTestRequest,
  type TaskTestDto,
  type TaskWorkspace,
  type TestCheck,
  type TestExpectation,
  type TestRunDto,
  type TestRunStatus,
  type runTaskTestsRequestSchema,
  type saveTaskTestRequestSchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { ExecutionService } from './execution-service.js';
import { commandsHash, type TaskService } from './task-service.js';

type SaveInput = z.output<typeof saveTaskTestRequestSchema>;
type RunInput = z.output<typeof runTaskTestsRequestSchema>;

const RUN_INCLUDE = { startedBy: { select: { username: true } } } satisfies Prisma.TaskTestRunInclude;
type RunWithStarter = Prisma.TaskTestRunGetPayload<{ include: typeof RUN_INCLUDE }>;

function parseJson<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

/** A value as text for comparing and showing: text as it is, everything else as JSON. */
export function asText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function asNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}

/** Whether an output value meets an expectation. */
export function meets(actual: unknown, expectation: OutputExpectation): boolean {
  const text = asText(actual);
  const wanted = expectation.value;
  switch (expectation.operator) {
    case 'equals':
    case 'notequals': {
      const a = asNumber(text);
      const b = asNumber(wanted);
      const equal = a !== null && b !== null ? a === b : text.trim() === wanted.trim();
      return expectation.operator === 'equals' ? equal : !equal;
    }
    case 'contains':
      return text.toLowerCase().includes(wanted.toLowerCase());
    case 'notcontains':
      return !text.toLowerCase().includes(wanted.toLowerCase());
    case 'isempty':
      return text.trim() === '' || text === '[]' || text === '{}';
    case 'isnotempty':
      return !(text.trim() === '' || text === '[]' || text === '{}');
    case 'greaterthan':
    case 'lessthan': {
      const a = asNumber(text);
      const b = asNumber(wanted);
      if (a === null || b === null) return false;
      return expectation.operator === 'greaterthan' ? a > b : a < b;
    }
    case 'matches':
      try {
        return new RegExp(wanted).test(text);
      } catch {
        return false;
      }
  }
}

const OPERATOR_TEXT: Record<OutputExpectation['operator'], string> = {
  equals: '=',
  notequals: '≠',
  contains: 'contains',
  notcontains: 'does not contain',
  isempty: 'is empty',
  isnotempty: 'is not empty',
  greaterthan: '>',
  lessthan: '<',
  matches: 'matches',
};

/** The checks of a finished run against the test's expectation. */
export function evaluate(expect: TestExpectation, execution: Pick<ExecutionDto, 'status' | 'errorMessage' | 'outputs'>, errorType: string | null): TestCheck[] {
  const checks: TestCheck[] = [{ check: 'Run', expected: expect.status === 'Completed' ? 'completes' : 'fails', actual: execution.status.toLowerCase(), passed: execution.status === expect.status }];
  if (expect.status === 'Failed') {
    if (expect.errorContains) {
      const message = execution.errorMessage ?? '';
      checks.push({ check: 'Error message', expected: `contains "${expect.errorContains}"`, actual: message, passed: message.toLowerCase().includes(expect.errorContains.toLowerCase()) });
    }
    if (expect.errorType) checks.push({ check: 'Error type', expected: expect.errorType, actual: errorType ?? '(unknown)', passed: errorType === expect.errorType });
  }
  for (const expectation of expect.outputs) {
    const outputs = execution.outputs ?? {};
    const present = Object.hasOwn(outputs, expectation.output);
    const actual = outputs[expectation.output];
    checks.push({
      check: `Output ${expectation.output}`,
      expected: VALUELESS_TEST_OPERATORS.includes(expectation.operator) ? OPERATOR_TEXT[expectation.operator] : `${OPERATOR_TEXT[expectation.operator]} ${expectation.value}`,
      actual: present ? asText(actual) : '(no such output)',
      passed: present && meets(actual, expectation),
    });
  }
  return checks;
}

/**
 * Task tests: sample inputs with the outcome they must give, run like any other run (one after
 * another, on the chosen agent or a free one) and checked when the run finishes. A task can
 * require every active test to pass on the local copy, as it is, before it is pushed.
 */
export class TaskTestService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tasks: TaskService,
    private readonly executions: ExecutionService,
    private readonly audit: AuditService,
  ) {
    tasks.onPush((taskId, commands, actor) => this.assertPassingForPush(taskId, commands, actor));
  }

  async list(taskId: number, workspace: TaskWorkspace, actor: AuthUser): Promise<TaskTestDto[]> {
    await this.tasks.get(taskId, actor, undefined).catch(() => {
      throw AppError.notFound('Task not found');
    });
    const current = await this.currentHash(taskId, workspace, actor);
    const tests = await this.prisma.taskTest.findMany({ where: { taskId }, orderBy: { id: 'asc' } });
    const runs = await this.prisma.taskTestRun.findMany({
      where: { testId: { in: tests.map((test) => test.id) }, workspace, ...(workspace === 'local' ? { startedById: actor.id } : {}) },
      include: RUN_INCLUDE,
      orderBy: { id: 'desc' },
    });
    return tests.map((test) => {
      const last = runs.find((run) => run.testId === test.id);
      return {
        id: test.id,
        taskId: test.taskId,
        name: test.name,
        inputs: parseJson<Record<string, unknown>>(test.inputValuesJson, {}),
        expect: testExpectationSchema.parse(parseJson(test.expectJson, {})),
        isActive: test.isActive,
        lastRun: last ? this.toRunDto(last, current) : null,
        updatedAt: test.updatedAt.toISOString(),
      };
    });
  }

  async create(taskId: number, input: SaveInput | SaveTaskTestRequest, actor: AuthUser, ipAddress: string): Promise<TaskTestDto> {
    const data = input as SaveInput;
    await this.tasks.get(taskId, actor, undefined);
    const test = await this.prisma.taskTest.create({
      data: { taskId, name: data.name, inputValuesJson: JSON.stringify(data.inputs ?? {}), expectJson: JSON.stringify(data.expect), isActive: data.isActive, createdById: actor.id },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.taskTestCreate, entityType: 'Task', entityId: taskId, details: { testId: test.id, name: test.name }, ipAddress });
    return this.one(taskId, test.id, actor);
  }

  async update(taskId: number, testId: number, input: SaveInput, actor: AuthUser, ipAddress: string): Promise<TaskTestDto> {
    await this.testOrThrow(taskId, testId, actor);
    await this.prisma.taskTest.update({
      where: { id: testId },
      data: { name: input.name, inputValuesJson: JSON.stringify(input.inputs ?? {}), expectJson: JSON.stringify(input.expect), isActive: input.isActive },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.taskTestUpdate, entityType: 'Task', entityId: taskId, details: { testId, name: input.name }, ipAddress });
    return this.one(taskId, testId, actor);
  }

  async delete(taskId: number, testId: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const test = await this.testOrThrow(taskId, testId, actor);
    await this.prisma.taskTest.delete({ where: { id: testId } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.taskTestDelete, entityType: 'Task', entityId: taskId, details: { testId, name: test.name }, ipAddress });
  }

  /**
   * Queues the tests and runs them one after another in the background; the answer comes at
   * once (the Tests panel follows the runs as they finish).
   */
  async run(taskId: number, input: RunInput, actor: AuthUser, ipAddress: string): Promise<TaskTestDto[]> {
    const { commands, versionNumber } = await this.tasks.commandsFor(taskId, actor, input.workspace);
    const tests = await this.prisma.taskTest.findMany({
      where: { taskId, ...(input.testIds ? { id: { in: input.testIds } } : { isActive: true }) },
      orderBy: { id: 'asc' },
    });
    if (tests.length === 0) throw AppError.badRequest(input.testIds ? 'No such tests' : 'The task has no active tests');
    const busy = await this.prisma.taskTestRun.count({ where: { testId: { in: tests.map((test) => test.id) }, status: { in: ['Queued', 'Running'] }, startedById: actor.id } });
    if (busy > 0) throw AppError.conflict('The tests are already running');
    const hash = commandsHash(commands);
    const runs = [];
    for (const test of tests) {
      runs.push(
        await this.prisma.taskTestRun.create({ data: { testId: test.id, workspace: input.workspace, versionNumber, commandsHash: hash, status: 'Queued', startedById: actor.id } }),
      );
    }
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.taskTestRun, entityType: 'Task', entityId: taskId, details: { tests: tests.length, workspace: input.workspace }, ipAddress });
    void this.runAll(taskId, runs.map((run, index) => ({ runId: run.id, test: tests[index]! })), input, actor, ipAddress);
    return this.list(taskId, input.workspace, actor);
  }

  private async runAll(taskId: number, queue: { runId: number; test: { inputValuesJson: string | null; expectJson: string } }[], input: RunInput, actor: AuthUser, ipAddress: string): Promise<void> {
    for (const { runId, test } of queue) {
      const expect = testExpectationSchema.parse(parseJson(test.expectJson, {}));
      let status: TestRunStatus = 'Error';
      let checks: TestCheck[] = [];
      let message: string | null = null;
      let executionId: string | null = null;
      try {
        await this.prisma.taskTestRun.update({ where: { id: runId }, data: { status: 'Running' } });
        const started = await this.executions.start(taskId, input.agentId, parseJson<Record<string, unknown>>(test.inputValuesJson, {}), actor, ipAddress, undefined, undefined, input.workspace);
        executionId = started.id;
        await this.prisma.taskTestRun.update({ where: { id: runId }, data: { executionId: BigInt(started.id) } });
        const finished = await this.executions.waitForFinish(started.id, expect.timeoutSeconds * 1000);
        if (!finished) {
          message = `The run took longer than ${expect.timeoutSeconds} s`;
          status = 'Failed';
        } else {
          const failure = await this.prisma.executionFailure.findUnique({ where: { executionId: BigInt(started.id) }, select: { errorType: true } });
          checks = evaluate(expect, finished, failure?.errorType ?? null);
          status = checks.every((check) => check.passed) ? 'Passed' : 'Failed';
          if (finished.status === 'Cancelled') message = 'The run was stopped';
        }
      } catch (error) {
        message = error instanceof Error ? error.message : 'The test could not run';
      }
      await this.prisma.taskTestRun
        .update({ where: { id: runId }, data: { status, checksJson: JSON.stringify(checks), message: message?.slice(0, 1000) ?? null, finishedAt: new Date(), ...(executionId ? { executionId: BigInt(executionId) } : {}) } })
        .catch(() => undefined);
    }
  }

  /** With "Pushing needs passing tests": every active test passed on this exact local copy. */
  private async assertPassingForPush(taskId: number, commands: Command[], actor: AuthUser): Promise<void> {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { requirePassingTests: true } });
    if (!task?.requirePassingTests) return;
    const tests = await this.prisma.taskTest.findMany({ where: { taskId, isActive: true }, select: { id: true, name: true } });
    if (tests.length === 0) return;
    const hash = commandsHash(commands);
    const failing: string[] = [];
    for (const test of tests) {
      const last = await this.prisma.taskTestRun.findFirst({ where: { testId: test.id, workspace: 'local', startedById: actor.id }, orderBy: { id: 'desc' } });
      if (!last || last.commandsHash !== hash || last.status !== 'Passed') failing.push(test.name);
    }
    if (failing.length > 0) {
      throw AppError.badRequest(`This task needs passing tests to be pushed. Run them on your local copy first; not passed: ${failing.join(', ')}`);
    }
  }

  private async currentHash(taskId: number, workspace: TaskWorkspace, actor: AuthUser): Promise<string | null> {
    try {
      return commandsHash((await this.tasks.commandsFor(taskId, actor, workspace)).commands);
    } catch {
      return null;
    }
  }

  private toRunDto(run: RunWithStarter, currentHash: string | null): TestRunDto {
    return {
      id: run.id,
      testId: run.testId,
      status: run.status as TestRunStatus,
      workspace: run.workspace === 'public' ? 'public' : 'local',
      versionNumber: run.versionNumber,
      executionId: run.executionId?.toString() ?? null,
      checks: parseJson<TestCheck[]>(run.checksJson, []),
      message: run.message,
      current: currentHash !== null && run.commandsHash === currentHash,
      startedBy: run.startedBy.username,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
    };
  }

  private async one(taskId: number, testId: number, actor: AuthUser): Promise<TaskTestDto> {
    const test = (await this.list(taskId, 'local', actor).catch(() => this.list(taskId, 'public', actor))).find((candidate) => candidate.id === testId);
    if (!test) throw AppError.notFound('Test not found');
    return test;
  }

  private async testOrThrow(taskId: number, testId: number, actor: AuthUser) {
    await this.tasks.get(taskId, actor, undefined);
    const test = await this.prisma.taskTest.findFirst({ where: { id: testId, taskId } });
    if (!test) throw AppError.notFound('Test not found');
    return test;
  }
}
