import fp from 'fastify-plugin';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { z, type ZodType } from 'zod';
import * as shared from '@task1/shared';

/**
 * OpenAPI documentation generated from the shared Zod schemas. Request validation stays in the
 * handlers (`parseOrThrow`), so route schemas here are documentation only: Fastify's own
 * validation and response serialization are turned off for them.
 */

interface RouteDoc {
  summary: string;
  description?: string;
  query?: ZodType;
  body?: ZodType;
  response?: ZodType;
  /** Status code of the successful answer (default 200). */
  status?: number;
  /** Roles allowed to call it; omitted = any signed-in user. */
  roles?: string;
  public?: boolean;
}

const ADMIN = 'Admin';
const EDITORS = 'Admin, Developer';
const RUNNERS = 'Admin, Developer, Runner';

const id = z.object({ id: z.coerce.number().int().positive() });
const executionId = z.object({ id: z.string().regex(/^\d+$/) });

const ROUTES: Record<string, RouteDoc & { params?: ZodType }> = {
  // Auth
  'POST /api/auth/login': { summary: 'Sign in', description: 'Returns an access token and sets the refresh cookie.', body: shared.loginRequestSchema, response: shared.authResponseSchema, public: true },
  'POST /api/auth/refresh': { summary: 'Refresh the access token', description: 'Uses (and rotates) the HttpOnly refresh cookie.', response: shared.authResponseSchema, public: true },
  'POST /api/auth/logout': { summary: 'Sign out', description: 'Revokes the refresh cookie session.', status: 204, public: true },
  'GET /api/auth/me': { summary: 'The signed-in user', response: shared.userDtoSchema },
  // Users and roles
  'GET /api/users': { summary: 'List users', query: shared.listUsersQuerySchema, response: shared.paginatedUsersSchema, roles: ADMIN },
  'GET /api/users/{id}': { summary: 'Get a user', params: id, response: shared.userDtoSchema, roles: ADMIN },
  'POST /api/users': { summary: 'Create a user', body: shared.createUserRequestSchema, response: shared.userDtoSchema, status: 201, roles: ADMIN },
  'PUT /api/users/{id}': { summary: 'Update a user', params: id, body: shared.updateUserRequestSchema, response: shared.userDtoSchema, roles: ADMIN },
  'DELETE /api/users/{id}': { summary: 'Deactivate a user', description: 'Soft delete; revokes their sessions.', params: id, status: 204, roles: ADMIN },
  'GET /api/roles': { summary: 'List roles with user counts', response: shared.roleListSchema, roles: ADMIN },
  'PUT /api/roles/{id}': { summary: 'Edit a role description', params: id, body: shared.updateRoleRequestSchema, response: shared.roleDtoSchema, roles: ADMIN },
  // Settings, audit
  'GET /api/settings': { summary: 'List system settings', description: 'Secret values are never returned.', response: shared.settingListSchema, roles: ADMIN },
  'PUT /api/settings': { summary: 'Change system settings', body: shared.updateSettingsRequestSchema, response: shared.settingListSchema, roles: ADMIN },
  'POST /api/settings/mail/test': { summary: 'Send a test email', body: shared.testEmailRequestSchema, status: 204, roles: ADMIN },
  'POST /api/settings/retention/run': { summary: 'Delete records past their retention now', response: shared.retentionResultSchema, roles: ADMIN },
  'GET /api/audit-logs': { summary: 'Search the audit log', query: shared.listAuditLogsQuerySchema, response: shared.paginatedAuditLogsSchema, roles: ADMIN },
  'GET /api/audit-logs/facets': { summary: 'Actions and target types in the audit log', response: shared.auditFacetsSchema, roles: ADMIN },
  // Folders and tasks
  'GET /api/folders': { summary: 'List task folders', query: shared.listFoldersQuerySchema, response: shared.folderListSchema, roles: EDITORS },
  'POST /api/folders': { summary: 'Create a folder', body: shared.createFolderRequestSchema, response: shared.folderDtoSchema, status: 201, roles: EDITORS },
  'PUT /api/folders/{id}': { summary: 'Rename or move a folder', params: id, body: shared.updateFolderRequestSchema, response: shared.folderDtoSchema, roles: EDITORS },
  'DELETE /api/folders/{id}': { summary: 'Delete an empty folder', params: id, status: 204, roles: EDITORS },
  'GET /api/tasks': { summary: 'List tasks', description: 'Public tasks, the user\'s local ones, or both.', query: shared.listTasksQuerySchema, response: shared.taskListSchema, roles: EDITORS },
  'POST /api/tasks': { summary: 'Create a task', description: 'New tasks start pulled in the creator\'s local workspace; the first push makes them public.', body: shared.createTaskRequestSchema, response: shared.taskDetailDtoSchema, status: 201, roles: EDITORS },
  'GET /api/tasks/{id}': { summary: 'Get a task', description: 'Its public version or the user\'s local copy (by default the local copy when there is one).', params: id, query: shared.getTaskQuerySchema, response: shared.taskDetailDtoSchema, roles: EDITORS },
  'PUT /api/tasks/{id}': { summary: 'Rename, describe or move a task', params: id, body: shared.updateTaskRequestSchema, response: shared.taskDetailDtoSchema, roles: EDITORS },
  'DELETE /api/tasks/{id}': { summary: 'Delete a task', params: id, status: 204, roles: EDITORS },
  'GET /api/tasks/{id}/versions': { summary: 'Version history', params: id, response: shared.taskVersionListSchema, roles: EDITORS },
  'GET /api/tasks/{id}/versions/{versionNumber}': {
    summary: 'Get one version',
    params: z.object({ id: z.coerce.number().int(), versionNumber: z.coerce.number().int() }),
    response: shared.taskVersionDtoSchema,
    roles: EDITORS,
  },
  'POST /api/tasks/{id}/versions': {
    summary: 'Publish commands as a new version',
    description: 'Without the local workspace. The JSON command model is the source of truth; `baseVersionNumber` detects concurrent edits (409); refused while another user has the task pulled.',
    params: id,
    body: shared.saveTaskVersionRequestSchema,
    response: shared.taskDetailDtoSchema,
    status: 201,
    roles: EDITORS,
  },
  'GET /api/tasks/{id}/dependencies': { summary: 'Tasks called through runtask', description: 'Directly or through each other, from the public version.', params: id, response: shared.taskDependencyListSchema, roles: EDITORS },
  'POST /api/tasks/{id}/pull': { summary: 'Pull a task', description: 'Copies the public version to the local workspace and locks the task for everyone else (409 when pulled by another user). Dependencies can be pulled or cloned with it.', params: id, body: shared.pullTaskRequestSchema, response: shared.taskDetailDtoSchema, roles: EDITORS },
  'PUT /api/tasks/{id}/draft': { summary: 'Save the pulled copy', description: 'No version is created.', params: id, body: shared.saveDraftRequestSchema, response: shared.taskDetailDtoSchema, roles: EDITORS },
  'POST /api/tasks/{id}/push': { summary: 'Push the pulled copy', description: 'Publishes it as the next version; releases the pull unless `keepPulled`.', params: id, body: shared.pushTaskRequestSchema, response: shared.taskDetailDtoSchema, roles: EDITORS },
  'POST /api/tasks/{id}/cancel-pull': { summary: 'Cancel a pull', description: 'Discards the local changes and unlocks the task. A task never pushed is deleted.', params: id, status: 204, roles: EDITORS },
  'POST /api/tasks/{id}/clone': { summary: 'Clone a task', description: 'A read-only copy of the current public version in the local workspace.', params: id, response: shared.taskDetailDtoSchema, roles: EDITORS },
  'DELETE /api/tasks/{id}/clone': { summary: 'Remove a clone from the local workspace', params: id, status: 204, roles: EDITORS },
  'POST /api/tasks/{id}/release-lock': { summary: 'Release a pull lock', description: 'Discards the puller\'s local changes.', params: id, response: shared.taskDetailDtoSchema, roles: ADMIN },
  // Agents and executions
  'GET /api/agents': { summary: 'Active agents with live status', response: shared.agentListSchema, roles: RUNNERS },
  'GET /api/admin/agents': { summary: 'All agents for administration', response: shared.adminAgentListSchema, roles: ADMIN },
  'PUT /api/admin/agents/{id}': { summary: 'Approve, reject, deactivate or activate an agent', params: id, body: shared.updateAgentRequestSchema, response: shared.adminAgentDtoSchema, roles: ADMIN },
  'POST /api/admin/agents/{id}/wake': {
    summary: "Wake an offline agent's machine (Wake-on-LAN)",
    description: 'Sends Wake-on-LAN packets from the server and through online agents of the same network (audited).',
    params: id,
    response: z.object({ sent: z.boolean(), relays: z.number().int() }),
    roles: ADMIN,
  },
  'GET /api/agent-groups': { summary: 'List agent groups', response: shared.agentGroupListSchema, roles: RUNNERS },
  'POST /api/agent-groups': { summary: 'Create an agent group', body: shared.saveAgentGroupRequestSchema, response: shared.agentGroupDtoSchema, status: 201, roles: ADMIN },
  'PUT /api/agent-groups/{id}': { summary: 'Change an agent group', params: id, body: shared.saveAgentGroupRequestSchema, response: shared.agentGroupDtoSchema, roles: ADMIN },
  'DELETE /api/agent-groups/{id}': { summary: 'Delete an agent group', description: '409 while schedules use it.', params: id, status: 204, roles: ADMIN },
  'POST /api/executions': { summary: 'Run a task', description: 'Starts the public version (or with `workspace: local` the user\'s local copy) on the given agent or the first free one.', body: shared.startExecutionRequestSchema, response: shared.executionDtoSchema, status: 201, roles: RUNNERS },
  'GET /api/executions': { summary: 'Execution history', description: 'Runners only see the runs they started.', query: shared.listExecutionsQuerySchema, response: shared.paginatedExecutionsSchema, roles: RUNNERS },
  'GET /api/executions/{id}': { summary: 'Get an execution', params: executionId, response: shared.executionDtoSchema, roles: RUNNERS },
  'GET /api/executions/{id}/logs': { summary: 'Log lines of an execution', params: executionId, response: shared.executionLogListSchema, roles: RUNNERS },
  'GET /api/executions/{id}/failure': { summary: 'Why an execution failed', description: 'The failing line, the task’s variables at that moment (secrets masked) and whether a screen picture exists; null when the agent sent no details.', params: executionId, response: shared.executionFailureDtoSchema.nullable(), roles: RUNNERS },
  'POST /api/executions/{id}/failure/analysis': { summary: 'Explain a failure with AI', description: 'Sends the error, the failing command, the last log lines, the variables (secrets left out) and, when allowed in the settings, the screen picture to the configured AI model; the answer is kept with the failure details.', params: executionId, body: shared.failureAnalysisRequestSchema, response: shared.failureAnalysisSchema, roles: RUNNERS },
  'POST /api/healings/lookup': { summary: 'Self-healing suggestions', description: 'The latest healing of each listed command (by the editor block id): the locator a run used instead and how similar it was.', body: shared.healingLookupRequestSchema, response: z.array(shared.healingSuggestionSchema), roles: EDITORS },
  'DELETE /api/healings/{commandId}': { summary: 'Forget the healings of a command', description: '`?applied=true` when the suggested locator was put into the command.', params: z.object({ commandId: z.string() }), status: 204, roles: EDITORS },
  'GET /api/selector-health/summary': { summary: 'Selector health figures', description: 'For the dashboard: element commands that ran in the period by their latest status (broken, healed, fallback, drifting, healthy), element uses rescued by self-healing or a fallback, and runs that completed thanks to them.', query: shared.selectorHealthQuerySchema, response: shared.selectorHealthSummarySchema, roles: RUNNERS },
  'GET /api/selector-health': { summary: 'Selector health report', description: 'Every element command that ran in the period with its latest status and similarity to the captured element, worst first.', query: shared.selectorHealthQuerySchema, response: shared.selectorHealthReportSchema, roles: EDITORS },
  'GET /api/executions/{id}/failure/screenshot': { summary: 'Screen picture of a failed execution', description: 'JPEG of the agent’s screen when the task failed.', params: executionId, roles: RUNNERS },
  'POST /api/executions/{id}/cancel': { summary: 'Stop a running execution', params: executionId, response: shared.executionDtoSchema, roles: RUNNERS },
  'GET /api/dashboard/stats': { summary: 'Dashboard metrics', query: shared.dashboardQuerySchema, response: shared.dashboardStatsSchema, roles: RUNNERS },
  // Performance
  'GET /api/business-units': { summary: 'List business units', query: z.object({ includeInactive: z.enum(['true', 'false']).optional() }), response: shared.businessUnitListSchema, roles: EDITORS },
  'POST /api/business-units': { summary: 'Create a business unit', body: shared.saveBusinessUnitRequestSchema, response: shared.businessUnitDtoSchema, status: 201, roles: ADMIN },
  'PUT /api/business-units/{id}': { summary: 'Change a business unit', params: id, body: shared.saveBusinessUnitRequestSchema.partial(), response: shared.businessUnitDtoSchema, roles: ADMIN },
  'DELETE /api/business-units/{id}': { summary: 'Delete a business unit', description: 'A unit with tasks or records is deactivated instead, so history keeps its labels.', params: id, status: 204, roles: ADMIN },
  'GET /api/performance': { summary: 'Performance report', description: 'Robot time against human time per task, business unit, robot, day or month, with the records of the period (last 30 days by default).', query: shared.performanceQuerySchema, response: shared.performanceReportSchema, roles: ADMIN },
  'GET /api/performance/export': { summary: 'Performance report as Excel', description: 'A workbook with a summary sheet and every record of the period.', query: shared.performanceQuerySchema, roles: ADMIN },
  // Human tasks (the Inbox)
  'GET /api/human-tasks': {
    summary: 'Human tasks of the Inbox',
    description: 'Open tasks (`view=open`, default) or the latest completed, cancelled and expired ones (`view=done`) the signed-in user may see: those naming their user name or role, or nobody.',
    query: z.object({ view: z.enum(['open', 'done']).optional() }),
    response: shared.humanTaskListSchema,
    roles: 'Everyone',
  },
  'GET /api/human-tasks/{id}': { summary: 'Get a human task', params: id, response: shared.humanTaskDtoSchema, roles: 'Everyone' },
  'GET /api/human-tasks/{id}/attachment': { summary: 'The file shown next to a human task', params: id, roles: 'Everyone' },
  'POST /api/human-tasks/{id}/complete': {
    summary: 'Complete a human task',
    description: 'The button pressed (`outcome`) and the form values; read-only fields keep their values. The run waiting for it goes on (audited).',
    params: id,
    body: shared.completeHumanTaskRequestSchema,
    response: shared.humanTaskDtoSchema,
    roles: 'Everyone',
  },
  // Work queues
  'GET /api/queues': { summary: 'List work queues', description: 'With the number of items per status.', response: shared.workQueueListSchema, roles: RUNNERS },
  'POST /api/queues': { summary: 'Create a work queue', body: shared.createWorkQueueRequestSchema, response: shared.workQueueDtoSchema, status: 201, roles: EDITORS },
  'GET /api/queues/{id}': { summary: 'Get a work queue', params: id, response: shared.workQueueDtoSchema, roles: RUNNERS },
  'PUT /api/queues/{id}': { summary: 'Change a work queue', params: id, body: shared.updateWorkQueueRequestSchema, response: shared.workQueueDtoSchema, roles: EDITORS },
  'DELETE /api/queues/{id}': { summary: 'Delete a work queue with its items', params: id, status: 204, roles: EDITORS },
  'GET /api/queues/{id}/items': { summary: 'Items of a queue', params: id, query: shared.listWorkItemsQuerySchema, response: shared.paginatedWorkItemsSchema, roles: RUNNERS },
  'POST /api/queues/{id}/items': { summary: 'Add items to a queue', description: 'One item or a list (bulk load). An item whose reference is already New, InProgress or Completed in the queue is not added again (`added: false`).', params: id, body: shared.addWorkItemsRequestSchema, response: z.array(shared.addWorkItemResultSchema), status: 201, roles: EDITORS },
  'POST /api/queues/{id}/items/{itemId}/retry': { summary: 'Put a failed item back in the queue', params: id.extend({ itemId: z.string() }), response: shared.workItemDtoSchema, roles: EDITORS },
  'DELETE /api/queues/{id}/items/{itemId}': { summary: 'Delete an item (not one being processed)', params: id.extend({ itemId: z.string() }), status: 204, roles: EDITORS },
  // Schedules
  'GET /api/schedules': { summary: 'List schedules', response: shared.scheduleListSchema, roles: RUNNERS },
  'GET /api/schedules/status': { summary: 'Whether the scheduler is running', response: z.object({ schedulerAvailable: z.boolean() }), roles: RUNNERS },
  'POST /api/schedules': { summary: 'Create a schedule', body: shared.createScheduleRequestSchema, response: shared.scheduleDtoSchema, status: 201, roles: RUNNERS },
  'PUT /api/schedules/{id}': { summary: 'Change a schedule', params: id, body: shared.updateScheduleRequestSchema, response: shared.scheduleDtoSchema, roles: RUNNERS },
  'DELETE /api/schedules/{id}': { summary: 'Delete a schedule', params: id, status: 204, roles: RUNNERS },
  'POST /api/schedules/{id}/run': { summary: 'Run a schedule now', params: id, status: 202, roles: RUNNERS },
  // Vaults and credentials
  'GET /api/vaults': { summary: 'Vaults the user can see', response: shared.vaultListSchema, roles: RUNNERS },
  'POST /api/vaults': { summary: 'Create a vault', body: shared.createVaultRequestSchema, response: shared.vaultDtoSchema, status: 201, roles: ADMIN },
  'PUT /api/vaults/{id}': { summary: 'Rename or describe a vault', params: id, body: shared.updateVaultRequestSchema, response: shared.vaultDtoSchema, roles: ADMIN },
  'DELETE /api/vaults/{id}': { summary: 'Delete a vault and its credentials', params: id, status: 204, roles: ADMIN },
  'GET /api/vaults/{id}/permissions': { summary: 'Access grants of a vault', params: id, response: shared.vaultPermissionListSchema, roles: ADMIN },
  'PUT /api/vaults/{id}/permissions': { summary: 'Replace the access grants of a vault', params: id, body: shared.replaceVaultPermissionsRequestSchema, response: shared.vaultPermissionListSchema, roles: ADMIN },
  'GET /api/vaults/{id}/credentials': { summary: 'Credentials in a vault (never with passwords)', params: id, response: shared.credentialListSchema, roles: RUNNERS },
  'POST /api/vaults/{id}/credentials': { summary: 'Add a credential', params: id, body: shared.createCredentialRequestSchema, response: shared.credentialDtoSchema, status: 201, roles: RUNNERS },
  'PUT /api/credentials/{id}': { summary: 'Change a credential', description: 'Omit the password to keep it.', params: id, body: shared.updateCredentialRequestSchema, response: shared.credentialDtoSchema, roles: RUNNERS },
  'DELETE /api/credentials/{id}': { summary: 'Delete a credential', params: id, status: 204, roles: RUNNERS },
  // Captures
  'POST /api/captures/web': { summary: 'Capture a web element', description: 'Long request: waits until the user picks an element in the agent’s browser.', body: shared.startWebCaptureRequestSchema, roles: EDITORS },
  'POST /api/captures/desktop': { summary: 'Capture a desktop element', description: 'Long request: waits for the pick on the agent’s desktop.', body: shared.startWebCaptureRequestSchema, roles: EDITORS },
  'POST /api/captures/region': { summary: 'Mark a screen area', description: 'Long request: waits until the user drags a rectangle on the agent’s screen (wait --type:screenchange).', body: shared.startWebCaptureRequestSchema, roles: EDITORS },
  'POST /api/captures/record/web': { summary: 'Record steps in the browser and on the desktop', description: 'Long request (up to 30 minutes): the Botream extension records clicks, text, choices, keys and pages in Chrome, the agent records clicks and keys in Windows programs, until Stop; the steps (in the order they happened) come back for the editor to turn into commands.', body: shared.startWebCaptureRequestSchema, response: shared.webRecordingResultSchema, roles: EDITORS },
  'POST /api/captures/record/finish': { summary: 'Stop the running recording', body: shared.startWebCaptureRequestSchema, response: z.object({ stopped: z.boolean() }), roles: EDITORS },
  'GET /api/captures/windows': { summary: 'Windows open on the agent machine', query: shared.listWindowsQuerySchema, response: shared.openWindowListSchema, roles: EDITORS },
  'GET /api/admin/agents/registration-token': { summary: 'The agent registration token (audited)', response: shared.agentRegistrationTokenSchema, roles: ADMIN },
  'GET /api/admin/agents/installer': { summary: 'The agent installer offered for download', response: shared.agentInstallerInfoSchema, roles: ADMIN },
  'PUT /api/admin/agents/installer': { summary: 'Upload a newer agent installer', description: 'The body is the MSI (application/octet-stream), `?fileName=Botream-Agent-x.y.z.msi`. Agents with auto-update on install it when idle.', query: z.object({ fileName: z.string() }), response: shared.agentInstallerInfoSchema, roles: ADMIN },
  'GET /api/agents/update': {
    summary: 'The newest agent installer, for self-updating agents',
    description: 'Polled by the BotreamAgent service; the SHA-256 is checked before it installs the MSI.',
    response: shared.agentUpdateInfoSchema,
    public: true,
  },
  'POST /api/agents/installation-check': {
    summary: "The agent installer's connection test",
    description: 'Checks the registration token and whether the agent name is free. Rate limited; failures are audited.',
    body: shared.agentInstallationCheckRequestSchema,
    response: shared.agentInstallationCheckResponseSchema,
    public: true,
  },
  'GET /api/setup/status': { summary: 'Whether the server still needs its first-run setup', response: shared.setupStatusSchema, public: true },
  'POST /api/ai/generate-task': { summary: 'Generate task DSL from a description (AI Task Generator)', body: shared.generateTaskRequestSchema, response: shared.generateTaskResponseSchema, roles: EDITORS },
  'POST /api/ai/refine-recording': { summary: 'Refine a recording with AI', description: 'Groups the recorded commands into steps, turns typed values into variables and repeats into loops, adds waits; element locators are never changed (a result that invents one is reported in problems).', body: shared.refineRecordingRequestSchema, response: shared.refineRecordingResponseSchema, roles: EDITORS },
  'POST /api/ai/explore': { summary: 'Explore with AI', description: 'The model drives a browser on the agent (tray app) to do the described task; every action is recorded with its captured element. Clicks that cannot be undone wait for approval, logins are done by hand. Poll GET /api/ai/explore/{id}.', body: shared.startExploreRequestSchema, response: shared.exploreSessionSchema, status: 201, roles: EDITORS },
  'GET /api/ai/explore/{id}': { summary: 'An exploration: progress, question, result', params: z.object({ id: z.string() }), response: shared.exploreSessionSchema, roles: EDITORS },
  'POST /api/ai/explore/{id}/answer': { summary: 'Answer the exploration\'s question', params: z.object({ id: z.string() }), body: shared.exploreAnswerSchema, response: shared.exploreSessionSchema, roles: EDITORS },
  'POST /api/ai/explore/{id}/stop': { summary: 'Stop an exploration (the steps so far are kept)', params: z.object({ id: z.string() }), response: shared.exploreSessionSchema, roles: EDITORS },  'GET /api/captures/files': { summary: 'A folder (or the drives) on the agent machine', query: shared.listFilesQuerySchema, response: shared.directoryListingSchema, roles: EDITORS },
  'POST /api/captures/path': {
    summary: 'Choose a path with the Windows dialog on the agent machine',
    description: 'Long request: waits until the user answers the Open / Save / folder dialog the agent shows; path is null when they cancel.',
    body: shared.pickPathRequestSchema,
    response: shared.pickPathResultSchema,
    roles: EDITORS,
  },
  // System
  'GET /api/system/health':{ summary: 'Liveness probe', response: shared.healthResponseSchema, public: true },
  'GET /api/system/health/details': { summary: 'SQL Server, scheduler and process health', description: '503 when the database is down.', response: shared.systemHealthSchema, roles: ADMIN },
};

/**
 * Shared component schemas. Recursive Zod schemas (commands contain commands) come out of
 * `z.toJSONSchema` with local `$defs`; those move here so their references resolve in the
 * OpenAPI document. Identical definitions are stored once.
 */
const componentSchemas: Record<string, object> = {};
const componentNames = new Map<string, string>();

function hoistDefinitions(schema: Record<string, unknown>): Record<string, unknown> {
  const { $defs: defs, ...rest } = schema as { $defs?: Record<string, unknown> };
  if (!defs) return schema;
  const renames = new Map<string, string>();
  for (const [key, definition] of Object.entries(defs)) {
    const content = JSON.stringify(definition);
    let name = componentNames.get(content);
    if (!name) {
      name = `Schema${componentNames.size + 1}`;
      componentNames.set(content, name);
    }
    renames.set(`#/$defs/${key}`, name);
  }
  const rewrite = (value: unknown): unknown =>
    JSON.parse(
      JSON.stringify(value).replace(/"#\/\$defs\/[^"]+"/g, (ref) => {
        const name = renames.get(JSON.parse(ref) as string);
        return name ? JSON.stringify(`#/components/schemas/${name}`) : ref;
      }),
    );
  for (const [key, definition] of Object.entries(defs)) componentSchemas[renames.get(`#/$defs/${key}`)!] ??= rewrite(definition) as object;
  return rewrite(rest) as Record<string, unknown>;
}

/** JSON Schema of a Zod schema as clients send (input) or receive (output) it. */
function jsonSchema(schema: ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Record<string, unknown>;
  return hoistDefinitions(rest);
}

const TAGS: Record<string, string> = {
  auth: 'Auth',
  users: 'Users',
  roles: 'Users',
  settings: 'Administration',
  'audit-logs': 'Administration',
  admin: 'Agents',
  agents: 'Agents',
  'agent-groups': 'Agents',
  folders: 'Tasks',
  tasks: 'Tasks',
  executions: 'Executions',
  dashboard: 'Executions',
  schedules: 'Schedules',
  queues: 'Queues',
  'human-tasks': 'Inbox',
  'business-units': 'Performance',
  performance: 'Performance',
  healings: 'Self-healing',
  'selector-health': 'Self-healing',
  vaults: 'Vaults',
  credentials: 'Vaults',
  captures: 'Captures',
  ai: 'AI',
  system: 'System',
  setup: 'Setup',
};

export const openApiPlugin = fp(
  async (app, options: { version: string }) => {
    // Handlers validate with Zod; route schemas only describe the API.
    app.setValidatorCompiler(() => (data) => ({ value: data }));
    app.setSerializerCompiler(() => (data) => JSON.stringify(data));

    app.addHook('onRoute', (route) => {
      if (route.url.startsWith('/api/docs')) {
        route.config = { ...route.config, public: true };
        return;
      }
      const openApiUrl = route.url.replace(/:(\w+)/g, '{$1}');
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      const doc = ROUTES[`${methods[0]} ${openApiUrl}`];
      if (!doc) {
        route.schema = { ...route.schema, hide: true };
        return;
      }
      const segment = openApiUrl.split('/')[2] ?? '';
      const status = doc.status ?? 200;
      const description = [doc.description, doc.roles ? `**Roles:** ${doc.roles}` : null].filter(Boolean).join('\n\n');
      route.schema = {
        tags: [TAGS[segment] ?? 'Other'],
        summary: doc.summary,
        ...(description ? { description } : {}),
        ...(doc.public ? { security: [] } : {}),
        ...(doc.params ? { params: jsonSchema(doc.params, 'input') } : {}),
        ...(doc.query ? { querystring: jsonSchema(doc.query, 'input') } : {}),
        ...(doc.body ? { body: jsonSchema(doc.body, 'input') } : {}),
        response: {
          [status]: doc.response ? jsonSchema(doc.response, 'output') : { description: 'Success', type: 'null' },
          '4XX': { description: 'Error', ...jsonSchema(shared.apiErrorSchema, 'output') },
        },
      };
    });

    await app.register(swagger, {
      openapi: {
        openapi: '3.1.0',
        info: {
          title: 'Botream RPA API',
          version: options.version,
          description:
            'REST API of the Botream RPA platform. Sign in with `POST /api/auth/login` and send the access token as `Authorization: Bearer <token>`. Live updates (execution logs, agent status) use Socket.io on `/monitor`; agents connect on `/agents`.',
        },
        // `schemas` fills while routes register; the document is generated on first request.
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }, schemas: componentSchemas },
        security: [{ bearerAuth: [] }],
      },
    });
    await app.register(swaggerUi, { routePrefix: '/api/docs', uiConfig: { docExpansion: 'list', persistAuthorization: true } });
  },
  { name: 'openapi' },
);
