import { z } from 'zod';

// ─── Work queues ──────────────────────────────────────────────────────
// A queue holds work items (invoices, orders…) that tasks add to and take from one at a time:
// each item is a transaction, a failed one is retried up to the queue's maxRetries, the others go on.

export const WORK_ITEM_STATUSES = ['New', 'InProgress', 'Completed', 'Failed'] as const;
export type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number];

const queueName = z.string().trim().min(1).max(100);
/** The item's payload: a record is the normal case, but any JSON value is kept. */
const itemData = z.unknown();

export const workQueueDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  maxRetries: z.number().int(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  counts: z.object({ New: z.number().int(), InProgress: z.number().int(), Completed: z.number().int(), Failed: z.number().int() }),
});
export type WorkQueueDto = z.infer<typeof workQueueDtoSchema>;
export const workQueueListSchema = z.array(workQueueDtoSchema);

export const createWorkQueueRequestSchema = z.object({
  name: queueName,
  description: z.string().trim().max(500).optional(),
  maxRetries: z.number().int().min(0).max(100).default(0),
});
export type CreateWorkQueueRequest = z.input<typeof createWorkQueueRequestSchema>;

export const updateWorkQueueRequestSchema = createWorkQueueRequestSchema.partial();
export type UpdateWorkQueueRequest = z.input<typeof updateWorkQueueRequestSchema>;

export const workItemDtoSchema = z.object({
  /** BigInt in the database, so a string on the wire. */
  id: z.string(),
  queueId: z.number().int(),
  status: z.enum(WORK_ITEM_STATUSES),
  priority: z.number().int(),
  reference: z.string().nullable(),
  data: itemData,
  result: itemData.nullable(),
  errorMessage: z.string().nullable(),
  attempt: z.number().int(),
  /** The execution processing (or that last processed) the item. */
  executionId: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type WorkItemDto = z.infer<typeof workItemDtoSchema>;

export const listWorkItemsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(WORK_ITEM_STATUSES).optional(),
  /** Matches the reference. */
  search: z.string().trim().max(200).optional(),
});
export type ListWorkItemsQuery = z.input<typeof listWorkItemsQuerySchema>;

export const paginatedWorkItemsSchema = z.object({
  items: z.array(workItemDtoSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type PaginatedWorkItems = z.infer<typeof paginatedWorkItemsSchema>;

/** One item to add (the web UI and the agent use the same shape). */
export const addWorkItemSchema = z.object({
  data: itemData,
  priority: z.number().int().min(-1000).max(1000).default(0),
  /** Business key: an item with the same reference that is New, InProgress or Completed is not added again. */
  reference: z.string().trim().max(200).optional(),
});
export type AddWorkItem = z.input<typeof addWorkItemSchema>;

/** `POST /queues/:id/items`: one item or a list of them (bulk load). */
export const addWorkItemsRequestSchema = z.union([addWorkItemSchema, z.array(addWorkItemSchema).min(1).max(5000)]);

/** What adding an item answers: the item id, and whether it existed already (same reference). */
export const addWorkItemResultSchema = z.object({ id: z.string(), added: z.boolean() });
export type AddWorkItemResult = z.infer<typeof addWorkItemResultSchema>;
export const addWorkItemResultListSchema = z.array(addWorkItemResultSchema);

// ─── Agent protocol ───────────────────────────────────────────────────

export const QUEUE_EVENTS = {
  /** Agent → server (ack): a queue operation of the running execution. */
  request: 'queue:request',
} as const;

/**
 * The `queue` command's operations, as the agent sends them. `next` takes the next New item of
 * the queue (highest priority, oldest first) and marks it InProgress for the execution;
 * `complete`/`fail` close the item taken by this execution (a failed item goes back to New while
 * retries are left); `count` counts items of a status (all when omitted).
 */
export const queueRequestPayloadSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), executionId: z.string().regex(/^\d+$/), queue: queueName, item: addWorkItemSchema }),
  z.object({ action: z.literal('next'), executionId: z.string().regex(/^\d+$/), queue: queueName }),
  z.object({ action: z.literal('complete'), executionId: z.string().regex(/^\d+$/), itemId: z.string().regex(/^\d+$/), result: itemData.optional() }),
  z.object({
    action: z.literal('fail'),
    executionId: z.string().regex(/^\d+$/),
    itemId: z.string().regex(/^\d+$/),
    reason: z.string().max(10_000),
    /** False for a business error (bad data): the item fails for good, retries are for technical failures. */
    retry: z.boolean().optional(),
  }),
  z.object({ action: z.literal('count'), executionId: z.string().regex(/^\d+$/), queue: queueName, status: z.enum(WORK_ITEM_STATUSES).optional() }),
]);
export type QueueRequestPayload = z.infer<typeof queueRequestPayloadSchema>;
