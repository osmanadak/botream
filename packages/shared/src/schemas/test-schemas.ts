import { z } from 'zod';
import { TASK_WORKSPACES } from './task-schemas.js';

// ─── Task tests ───────────────────────────────────────────────────────
// A test runs the task with sample inputs and checks what comes out: whether it completes (or
// fails as it should), and the values of its outputs. Tests run on the local copy before pushing
// (a task can require passing tests to push) or on the public version.

export const TEST_OPERATORS = ['equals', 'notequals', 'contains', 'notcontains', 'isempty', 'isnotempty', 'greaterthan', 'lessthan', 'matches'] as const;
export type TestOperator = (typeof TEST_OPERATORS)[number];

/** Operators that take no expected value. */
export const VALUELESS_TEST_OPERATORS: readonly TestOperator[] = ['isempty', 'isnotempty'];

export const TEST_RUN_STATUSES = ['Queued', 'Running', 'Passed', 'Failed', 'Error'] as const;
export type TestRunStatus = (typeof TEST_RUN_STATUSES)[number];

export const outputExpectationSchema = z.object({
  /** An output the task declares (`output --name`). */
  output: z.string().trim().min(1).max(100),
  operator: z.enum(TEST_OPERATORS),
  value: z.string().max(10_000).default(''),
});
export type OutputExpectation = z.infer<typeof outputExpectationSchema>;

export const testExpectationSchema = z.object({
  /** Completed: the run must finish; Failed: it must fail (e.g. bad data is refused). */
  status: z.enum(['Completed', 'Failed']).default('Completed'),
  /** Failed: the error message must contain this. */
  errorContains: z.string().trim().max(1000).optional(),
  /** Failed: the error must be of this type (throw = Business, technical = System). */
  errorType: z.enum(['Business', 'System']).optional(),
  outputs: z.array(outputExpectationSchema).max(100).default([]),
  /** Seconds the run may take; longer counts as failed. */
  timeoutSeconds: z.number().int().min(10).max(24 * 3600).default(600),
});
export type TestExpectation = z.infer<typeof testExpectationSchema>;

/** One check of a finished test run: what was expected, what came, and whether it matched. */
export const testCheckSchema = z.object({ check: z.string(), expected: z.string(), actual: z.string(), passed: z.boolean() });
export type TestCheck = z.infer<typeof testCheckSchema>;

export const testRunDtoSchema = z.object({
  id: z.number().int(),
  testId: z.number().int(),
  status: z.enum(TEST_RUN_STATUSES),
  workspace: z.enum(TASK_WORKSPACES),
  /** The public version that ran; null for a local copy. */
  versionNumber: z.number().int().nullable(),
  executionId: z.string().nullable(),
  checks: z.array(testCheckSchema),
  message: z.string().nullable(),
  /** The run was of the task as it is now (same commands); otherwise the task changed since. */
  current: z.boolean(),
  startedBy: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type TestRunDto = z.infer<typeof testRunDtoSchema>;

export const taskTestDtoSchema = z.object({
  id: z.number().int(),
  taskId: z.number().int(),
  name: z.string(),
  inputs: z.record(z.string(), z.unknown()),
  expect: testExpectationSchema,
  isActive: z.boolean(),
  /** The latest run in the requested workspace, if any. */
  lastRun: testRunDtoSchema.nullable(),
  updatedAt: z.string(),
});
export type TaskTestDto = z.infer<typeof taskTestDtoSchema>;
export const taskTestListSchema = z.array(taskTestDtoSchema);

export const saveTaskTestRequestSchema = z.object({
  name: z.string().trim().min(1, 'Give the test a name').max(200),
  inputs: z.record(z.string(), z.unknown()).default({}),
  expect: testExpectationSchema,
  isActive: z.boolean().default(true),
});
export type SaveTaskTestRequest = z.input<typeof saveTaskTestRequestSchema>;

export const listTaskTestsQuerySchema = z.object({ workspace: z.enum(TASK_WORKSPACES).default('local') });

export const runTaskTestsRequestSchema = z.object({
  /** Local: the user's copy (before pushing); public: the pushed version. */
  workspace: z.enum(TASK_WORKSPACES).default('local'),
  /** Omitted: every active test. */
  testIds: z.array(z.number().int().positive()).max(200).optional(),
  agentId: z.number().int().positive().optional(),
});
export type RunTaskTestsRequest = z.input<typeof runTaskTestsRequestSchema>;
