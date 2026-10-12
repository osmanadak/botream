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
  /** Permissions that allow calling it (any of them); omitted = any signed-in user. */
  permissions?: string;
  public?: boolean;
}

const EVERYONE = 'none (any signed-in user)';

const id = z.object({ id: z.coerce.number().int().positive() });
const executionId = z.object({ id: z.string().regex(/^\d+$/) });

const ROUTES: Record<string, RouteDoc & { params?: ZodType }> = {
  // Auth
  'POST /api/auth/login': { summary: 'Sign in', description: 'Returns an access token and sets the refresh cookie.', body: shared.loginRequestSchema, response: shared.authResponseSchema, public: true },
  'POST /api/auth/refresh': { summary: 'Refresh the access token', description: 'Uses (and rotates) the HttpOnly refresh cookie.', response: shared.authResponseSchema, public: true },
  'POST /api/auth/logout': { summary: 'Sign out', description: 'Revokes the refresh cookie session.', status: 204, public: true },
  'GET /api/auth/me': { summary: 'The signed-in user', response: shared.userDtoSchema },
  // Users and roles
  'GET /api/users': { summary: 'List users', query: shared.listUsersQuerySchema, response: shared.paginatedUsersSchema, permissions: 'users.manage' },
  'GET /api/users/{id}': { summary: 'Get a user', params: id, response: shared.userDtoSchema, permissions: 'users.manage' },
  'POST /api/users': { summary: 'Create a user', description: '`roles`: one or more role names (the older `role` with one name is still accepted).', body: shared.createUserRequestSchema, response: shared.userDtoSchema, status: 201, permissions: 'users.manage' },
  'PUT /api/users/{id}': { summary: 'Update a user', description: '`roles` replaces the user\'s roles (not for directory accounts); the change applies to their next request.', params: id, body: shared.updateUserRequestSchema, response: shared.userDtoSchema, permissions: 'users.manage' },
  'DELETE /api/users/{id}': { summary: 'Deactivate a user', description: 'Soft delete; revokes their sessions.', params: id, status: 204, permissions: 'users.manage' },
  'GET /api/roles': { summary: 'List roles', description: 'With their permissions, directory groups and active user counts; Admin first.', response: shared.roleListSchema, permissions: 'users.manage' },
  'GET /api/roles/names': { summary: 'Role names', description: 'For any signed-in user (e.g. to assign a human task to a role).', response: shared.roleNameListSchema, permissions: EVERYONE },
  'GET /api/roles/{id}': { summary: 'Get a role', params: id, response: shared.roleDtoSchema, permissions: 'users.manage' },
  'POST /api/roles': { summary: 'Create a role', description: 'A name (unique, ignoring case), a description, permissions and directory groups.', body: shared.saveRoleRequestSchema, response: shared.roleDtoSchema, status: 201, permissions: 'users.manage' },
  'PUT /api/roles/{id}': { summary: 'Change a role', description: 'Fields left out stay as they are. The Admin role keeps its name and every permission: only its description and directory groups change.', params: id, body: shared.updateRoleRequestSchema, response: shared.roleDtoSchema, permissions: 'users.manage' },
  'DELETE /api/roles/{id}': { summary: 'Delete a role', description: '409 for the Admin role and for a role users still have; its vault grants are removed with it.', params: id, status: 204, permissions: 'users.manage' },
  // Settings, audit
  'GET /api/settings': { summary: 'List system settings', description: 'Secret values are never returned.', response: shared.settingListSchema, permissions: 'settings.manage' },
  'PUT /api/settings': { summary: 'Change system settings', body: shared.updateSettingsRequestSchema, response: shared.settingListSchema, permissions: 'settings.manage' },
  'POST /api/settings/mail/test': { summary: 'Send a test email', body: shared.testEmailRequestSchema, status: 204, permissions: 'settings.manage' },
  'POST /api/settings/retention/run': { summary: 'Delete records past their retention now', response: shared.retentionResultSchema, permissions: 'settings.manage' },
  'GET /api/audit-logs': { summary: 'Search the audit log', query: shared.listAuditLogsQuerySchema, response: shared.paginatedAuditLogsSchema, permissions: 'audit.view' },
  'GET /api/audit-logs/facets': { summary: 'Actions and target types in the audit log', response: shared.auditFacetsSchema, permissions: 'audit.view' },
  // License
  'GET /api/license/status': { summary: 'License status', description: 'valid, expiringSoon (30 days or less), expired, trial or trialExpired, with the last valid day and the days left; no counts. Runs are refused while expired or trialExpired.', response: shared.licenseStatusDtoSchema, permissions: EVERYONE },
  'GET /api/license': { summary: 'The license, usage and history', description: 'The license in force, the seats in use (Administrators: users.manage, Bot Creators: tasks.edit, Runners: approved agents) and every uploaded license.', response: shared.licenseInfoDtoSchema, permissions: 'members of the Admin role' },
  'POST /api/license/check': { summary: 'Check a license file', description: 'Verifies the text of a .lic file without installing it; warns when fewer seats are licensed than used.', body: shared.uploadLicenseRequestSchema, response: shared.licenseCheckResultSchema, permissions: 'members of the Admin role' },
  'POST /api/license': { summary: 'Install a license file', description: '`content`: the text of the .lic file. Refused when the signature does not match, the format is unknown or it has already expired (audited).', body: shared.uploadLicenseRequestSchema, response: shared.licenseUploadResultSchema, status: 201, permissions: 'members of the Admin role' },
  // Folders and tasks
  'GET /api/folders': { summary: 'List task folders', query: shared.listFoldersQuerySchema, response: shared.folderListSchema, permissions: 'tasks.edit' },
  'POST /api/folders': { summary: 'Create a folder', body: shared.createFolderRequestSchema, response: shared.folderDtoSchema, status: 201, permissions: 'tasks.edit' },
  'PUT /api/folders/{id}': { summary: 'Rename or move a folder', params: id, body: shared.updateFolderRequestSchema, response: shared.folderDtoSchema, permissions: 'tasks.edit' },
  'DELETE /api/folders/{id}': { summary: 'Delete an empty folder', params: id, status: 204, permissions: 'tasks.edit' },
  'GET /api/tasks': { summary: 'List tasks', description: 'Public tasks, the user\'s local ones, or both.', query: shared.listTasksQuerySchema, response: shared.taskListSchema, permissions: 'tasks.edit' },
  'POST /api/tasks': { summary: 'Create a task', description: 'New tasks start pulled in the creator\'s local workspace; the first push makes them public.', body: shared.createTaskRequestSchema, response: shared.taskDetailDtoSchema, status: 201, permissions: 'tasks.edit' },
  'GET /api/tasks/{id}': { summary: 'Get a task', description: 'Its public version or the user\'s local copy (by default the local copy when there is one).', params: id, query: shared.getTaskQuerySchema, response: shared.taskDetailDtoSchema, permissions: 'tasks.edit' },
  'PUT /api/tasks/{id}': { summary: 'Rename, describe or move a task', params: id, body: shared.updateTaskRequestSchema, response: shared.taskDetailDtoSchema, permissions: 'tasks.edit' },
  'DELETE /api/tasks/{id}': { summary: 'Delete a task', params: id, status: 204, permissions: 'tasks.edit' },
  'GET /api/tasks/{id}/versions': { summary: 'Version history', params: id, response: shared.taskVersionListSchema, permissions: 'tasks.edit' },
  'GET /api/tasks/{id}/versions/{versionNumber}': {
    summary: 'Get one version',
    params: z.object({ id: z.coerce.number().int(), versionNumber: z.coerce.number().int() }),
    response: shared.taskVersionDtoSchema,
    permissions: 'tasks.edit',
  },
  'POST /api/tasks/{id}/versions': {
    summary: 'Publish commands as a new version',
    description: 'Without the local workspace. The JSON command model is the source of truth; `baseVersionNumber` detects concurrent edits (409); refused while another user has the task pulled.',
    params: id,
    body: shared.saveTaskVersionRequestSchema,
    response: shared.taskDetailDtoSchema,
    status: 201,
    permissions: 'tasks.edit',
  },
  'GET /api/tasks/{id}/dependencies': { summary: 'Tasks called through runtask', description: 'Directly or through each other, from the public version.', params: id, response: shared.taskDependencyListSchema, permissions: 'tasks.edit' },
  'POST /api/tasks/{id}/pull': { summary: 'Pull a task', description: 'Copies the public version to the local workspace and locks the task for everyone else (409 when pulled by another user). Dependencies can be pulled or cloned with it.', params: id, body: shared.pullTaskRequestSchema, response: shared.taskDetailDtoSchema, permissions: 'tasks.edit' },
  'PUT /api/tasks/{id}/draft': { summary: 'Save the pulled copy', description: 'No version is created.', params: id, body: shared.saveDraftRequestSchema, response: shared.taskDetailDtoSchema, permissions: 'tasks.edit' },
  'POST /api/tasks/{id}/push': { summary: 'Push the pulled copy', description: 'Publishes it as the next version; releases the pull unless `keepPulled`.', params: id, body: shared.pushTaskRequestSchema, response: shared.taskDetailDtoSchema, permissions: 'tasks.edit' },
  'POST /api/tasks/{id}/cancel-pull': { summary: 'Cancel a pull', description: 'Discards the local changes and unlocks the task. A task never pushed is deleted.', params: id, status: 204, permissions: 'tasks.edit' },
  'POST /api/tasks/{id}/clone': { summary: 'Clone a task', description: 'A read-only copy of the current public version in the local workspace.', params: id, response: shared.taskDetailDtoSchema, permissions: 'tasks.edit' },
  'DELETE /api/tasks/{id}/clone': { summary: 'Remove a clone from the local workspace', params: id, status: 204, permissions: 'tasks.edit' },
  'POST /api/tasks/{id}/release-lock': { summary: 'Release a pull lock', description: 'Discards the puller\'s local changes.', params: id, response: shared.taskDetailDtoSchema, permissions: 'tasks.releaseLocks' },
  'GET /api/tasks/{id}/documentation': {
    summary: 'Task documentation',
    description: 'The written parts (technical description, developer notes) and a technical summary generated now from the published version or the user\'s local copy (`source`). Secrets are never included.',
    params: id,
    query: shared.documentationQuerySchema,
    response: shared.taskDocumentationDtoSchema,
    permissions: 'tasks.edit',
  },
  'PUT /api/tasks/{id}/documentation': {
    summary: 'Save the written documentation',
    description: 'Remembers who saved it and the task version it describes (audited as TASK_DOCUMENTATION_UPDATE).',
    params: id,
    body: shared.updateTaskDocumentationRequestSchema,
    response: shared.taskDocumentationDtoSchema,
    permissions: 'tasks.edit',
  },
  'POST /api/tasks/{id}/documentation/improve': {
    summary: 'Improve the documentation with AI',
    description: 'The configured AI model rewrites the technical description and tidies the developer notes from the generated summary; nothing is saved (409 when no AI model is set up).',
    params: id,
    body: shared.improveDocumentationRequestSchema,
    response: shared.improveDocumentationResponseSchema,
    permissions: 'tasks.edit',
  },
  'GET /api/tasks/{id}/documentation.pdf': {
    summary: 'Task documentation as PDF',
    description: 'Cover, contents, the written parts and the generated sections, with labels in English or Turkish (`lang`).',
    params: id,
    query: shared.documentationPdfQuerySchema,
    permissions: 'tasks.edit',
  },
  // Agents and executions
  'GET /api/agents': { summary: 'Active agents with live status', response: shared.agentListSchema, permissions: 'tasks.run, executions.viewAll, tasks.edit, schedules.manage, triggers.manage, agents.manage' },
  'GET /api/admin/agents': { summary: 'All agents for administration', response: shared.adminAgentListSchema, permissions: 'agents.manage' },
  'PUT /api/admin/agents/{id}': { summary: 'Approve, reject, deactivate or activate an agent', params: id, body: shared.updateAgentRequestSchema, response: shared.adminAgentDtoSchema, permissions: 'agents.manage' },
  'POST /api/admin/agents/{id}/wake': {
    summary: "Wake an offline agent's machine (Wake-on-LAN)",
    description: 'Sends Wake-on-LAN packets from the server and through online agents of the same network (audited).',
    params: id,
    response: z.object({ sent: z.boolean(), relays: z.number().int() }),
    permissions: 'agents.manage',
  },
  'GET /api/agent-groups': { summary: 'List agent groups', response: shared.agentGroupListSchema, permissions: 'tasks.run, agents.manage, schedules.manage, triggers.manage' },
  'POST /api/agent-groups': { summary: 'Create an agent group', body: shared.saveAgentGroupRequestSchema, response: shared.agentGroupDtoSchema, status: 201, permissions: 'agents.manage' },
  'PUT /api/agent-groups/{id}': { summary: 'Change an agent group', params: id, body: shared.saveAgentGroupRequestSchema, response: shared.agentGroupDtoSchema, permissions: 'agents.manage' },
  'DELETE /api/agent-groups/{id}': { summary: 'Delete an agent group', description: '409 while schedules use it.', params: id, status: 204, permissions: 'agents.manage' },
  'POST /api/executions': { summary: 'Run a task', description: 'Starts the public version (or with `workspace: local` the user\'s local copy) on the given agent or the first free one.', body: shared.startExecutionRequestSchema, response: shared.executionDtoSchema, status: 201, permissions: 'tasks.run' },
  'GET /api/executions': { summary: 'Execution history', description: 'Without executions.viewAll, only the runs the user started.', query: shared.listExecutionsQuerySchema, response: shared.paginatedExecutionsSchema, permissions: 'tasks.run, executions.viewAll' },
  'GET /api/executions/{id}': { summary: 'Get an execution', params: executionId, response: shared.executionDtoSchema, permissions: 'tasks.run, executions.viewAll' },
  'GET /api/executions/{id}/logs': { summary: 'Log lines of an execution', params: executionId, response: shared.executionLogListSchema, permissions: 'tasks.run, executions.viewAll' },
  'GET /api/executions/{id}/failure': { summary: 'Why an execution failed', description: 'The failing line, the task’s variables at that moment (secrets masked) and whether a screen picture exists; null when the agent sent no details.', params: executionId, response: shared.executionFailureDtoSchema.nullable(), permissions: 'tasks.run, executions.viewAll' },
  'POST /api/executions/{id}/failure/analysis': { summary: 'Explain a failure with AI', description: 'Sends the error, the failing command, the last log lines, the variables (secrets left out) and, when allowed in the settings, the screen picture to the configured AI model; the answer is kept with the failure details.', params: executionId, body: shared.failureAnalysisRequestSchema, response: shared.failureAnalysisSchema, permissions: 'tasks.run, executions.viewAll' },
  'POST /api/healings/lookup': { summary: 'Self-healing suggestions', description: 'The latest healing of each listed command (by the editor block id): the locator a run used instead and how similar it was.', body: shared.healingLookupRequestSchema, response: z.array(shared.healingSuggestionSchema), permissions: 'tasks.edit' },
  'DELETE /api/healings/{commandId}': { summary: 'Forget the healings of a command', description: '`?applied=true` when the suggested locator was put into the command.', params: z.object({ commandId: z.string() }), status: 204, permissions: 'tasks.edit' },
  'GET /api/selector-health/summary': { summary: 'Selector health figures', description: 'For the dashboard: element commands that ran in the period by their latest status (broken, healed, fallback, drifting, healthy), element uses rescued by self-healing or a fallback, and runs that completed thanks to them.', query: shared.selectorHealthQuerySchema, response: shared.selectorHealthSummarySchema, permissions: 'tasks.run, tasks.edit' },
  'GET /api/selector-health': { summary: 'Selector health report', description: 'Every element command that ran in the period with its latest status and similarity to the captured element, worst first.', query: shared.selectorHealthQuerySchema, response: shared.selectorHealthReportSchema, permissions: 'tasks.edit' },
  'GET /api/executions/{id}/failure/screenshot': { summary: 'Screen picture of a failed execution', description: 'JPEG of the agent’s screen when the task failed.', params: executionId, permissions: 'tasks.run, executions.viewAll' },
  'POST /api/executions/{id}/cancel': { summary: 'Stop a running execution', params: executionId, response: shared.executionDtoSchema, permissions: 'tasks.run' },
  'GET /api/dashboard/stats': { summary: 'Dashboard metrics', query: shared.dashboardQuerySchema, response: shared.dashboardStatsSchema, permissions: 'tasks.run, executions.viewAll' },
  // Performance
  'GET /api/business-units': { summary: 'List business units', query: z.object({ includeInactive: z.enum(['true', 'false']).optional() }), response: shared.businessUnitListSchema, permissions: 'tasks.edit, performance.view' },
  'POST /api/business-units': { summary: 'Create a business unit', body: shared.saveBusinessUnitRequestSchema, response: shared.businessUnitDtoSchema, status: 201, permissions: 'performance.view' },
  'PUT /api/business-units/{id}': { summary: 'Change a business unit', params: id, body: shared.saveBusinessUnitRequestSchema.partial(), response: shared.businessUnitDtoSchema, permissions: 'performance.view' },
  'DELETE /api/business-units/{id}': { summary: 'Delete a business unit', description: 'A unit with tasks or records is deactivated instead, so history keeps its labels.', params: id, status: 204, permissions: 'performance.view' },
  'GET /api/performance': { summary: 'Performance report', description: 'Robot time against human time per task, business unit, robot, day or month, with the records of the period (last 30 days by default).', query: shared.performanceQuerySchema, response: shared.performanceReportSchema, permissions: 'performance.view' },
  'GET /api/performance/export': { summary: 'Performance report as Excel', description: 'A workbook with a summary sheet and every record of the period.', query: shared.performanceQuerySchema, permissions: 'performance.view' },
  // Human tasks (the Inbox)
  'GET /api/human-tasks': {
    summary: 'Human tasks of the Inbox',
    description: 'Open tasks (`view=open`, default) or the latest completed, cancelled and expired ones (`view=done`) the signed-in user may see: those naming their user name or one of their roles, or nobody.',
    query: z.object({ view: z.enum(['open', 'done']).optional() }),
    response: shared.humanTaskListSchema,
    permissions: EVERYONE,
  },
  'GET /api/human-tasks/{id}': { summary: 'Get a human task', params: id, response: shared.humanTaskDtoSchema, permissions: EVERYONE },
  'GET /api/human-tasks/{id}/attachment': { summary: 'The file shown next to a human task', params: id, permissions: EVERYONE },
  'POST /api/human-tasks/{id}/complete': {
    summary: 'Complete a human task',
    description: 'The button pressed (`outcome`) and the form values; read-only fields keep their values. The run waiting for it goes on (audited).',
    params: id,
    body: shared.completeHumanTaskRequestSchema,
    response: shared.humanTaskDtoSchema,
    permissions: EVERYONE,
  },
  // Work queues
  'GET /api/queues': { summary: 'List work queues', description: 'With the number of items per status.', response: shared.workQueueListSchema, permissions: 'tasks.run, queues.manage' },
  'POST /api/queues': { summary: 'Create a work queue', body: shared.createWorkQueueRequestSchema, response: shared.workQueueDtoSchema, status: 201, permissions: 'queues.manage' },
  'GET /api/queues/{id}': { summary: 'Get a work queue', params: id, response: shared.workQueueDtoSchema, permissions: 'tasks.run, queues.manage' },
  'PUT /api/queues/{id}': { summary: 'Change a work queue', params: id, body: shared.updateWorkQueueRequestSchema, response: shared.workQueueDtoSchema, permissions: 'queues.manage' },
  'DELETE /api/queues/{id}': { summary: 'Delete a work queue with its items', params: id, status: 204, permissions: 'queues.manage' },
  'GET /api/queues/{id}/items': { summary: 'Items of a queue', params: id, query: shared.listWorkItemsQuerySchema, response: shared.paginatedWorkItemsSchema, permissions: 'tasks.run, queues.manage' },
  'POST /api/queues/{id}/items': { summary: 'Add items to a queue', description: 'One item or a list (bulk load). An item whose reference is already New, InProgress or Completed in the queue is not added again (`added: false`).', params: id, body: shared.addWorkItemsRequestSchema, response: z.array(shared.addWorkItemResultSchema), status: 201, permissions: 'queues.manage' },
  'POST /api/queues/{id}/items/{itemId}/retry': { summary: 'Put a failed item back in the queue', params: id.extend({ itemId: z.string() }), response: shared.workItemDtoSchema, permissions: 'queues.manage' },
  'DELETE /api/queues/{id}/items/{itemId}': { summary: 'Delete an item (not one being processed)', params: id.extend({ itemId: z.string() }), status: 204, permissions: 'queues.manage' },
  // Schedules
  'GET /api/schedules': { summary: 'List schedules', response: shared.scheduleListSchema, permissions: 'schedules.manage' },
  'GET /api/schedules/status': { summary: 'Whether the scheduler is running', response: z.object({ schedulerAvailable: z.boolean() }), permissions: 'schedules.manage' },
  'POST /api/schedules': { summary: 'Create a schedule', body: shared.createScheduleRequestSchema, response: shared.scheduleDtoSchema, status: 201, permissions: 'schedules.manage' },
  'PUT /api/schedules/{id}': { summary: 'Change a schedule', params: id, body: shared.updateScheduleRequestSchema, response: shared.scheduleDtoSchema, permissions: 'schedules.manage' },
  'DELETE /api/schedules/{id}': { summary: 'Delete a schedule', params: id, status: 204, permissions: 'schedules.manage' },
  'POST /api/schedules/{id}/run': { summary: 'Run a schedule now', params: id, status: 202, permissions: 'schedules.manage' },
  // Vaults and credentials
  'GET /api/vaults': { summary: 'Vaults the user can see', response: shared.vaultListSchema, permissions: 'tasks.run, vaults.readAll, vaults.manage' },
  'POST /api/vaults': { summary: 'Create a vault', body: shared.createVaultRequestSchema, response: shared.vaultDtoSchema, status: 201, permissions: 'vaults.manage' },
  'PUT /api/vaults/{id}': { summary: 'Rename or describe a vault', params: id, body: shared.updateVaultRequestSchema, response: shared.vaultDtoSchema, permissions: 'vaults.manage' },
  'DELETE /api/vaults/{id}': { summary: 'Delete a vault and its credentials', params: id, status: 204, permissions: 'vaults.manage' },
  'GET /api/vaults/{id}/permissions': { summary: 'Access grants of a vault', params: id, response: shared.vaultPermissionListSchema, permissions: 'vaults.manage' },
  'PUT /api/vaults/{id}/permissions': { summary: 'Replace the access grants of a vault', params: id, body: shared.replaceVaultPermissionsRequestSchema, response: shared.vaultPermissionListSchema, permissions: 'vaults.manage' },
  'GET /api/vaults/{id}/credentials': { summary: 'Credentials in a vault (never with passwords)', params: id, response: shared.credentialListSchema, permissions: 'tasks.run, vaults.readAll, vaults.manage' },
  'POST /api/vaults/{id}/credentials': { summary: 'Add a credential', params: id, body: shared.createCredentialRequestSchema, response: shared.credentialDtoSchema, status: 201, permissions: 'tasks.run, vaults.readAll, vaults.manage' },
  'POST /api/vaults/test-connection': { summary: 'Try a CyberArk connection', description: 'Fetches a test account through the Central Credential Provider and answers with its username only. With vaultId, certificates left out are the stored ones.', body: shared.testCyberArkConnectionRequestSchema, response: shared.cyberArkTestResultSchema, permissions: 'vaults.manage' },
  'POST /api/vaults/{id}/credentials/test': { summary: "Try a CyberArk credential's lookup", description: 'Answers with the username only, never the password.', params: id, body: shared.testCyberArkCredentialRequestSchema, response: shared.cyberArkTestResultSchema, permissions: 'vaults.manage (write access to the vault)' },
  'PUT /api/credentials/{id}': { summary: 'Change a credential', description: 'Omit the password to keep it.', params: id, body: shared.updateCredentialRequestSchema, response: shared.credentialDtoSchema, permissions: 'tasks.run, vaults.readAll, vaults.manage' },
  'DELETE /api/credentials/{id}': { summary: 'Delete a credential', params: id, status: 204, permissions: 'tasks.run, vaults.readAll, vaults.manage' },
  // Captures
  'POST /api/captures/web': { summary: 'Capture a web element', description: 'Long request: waits until the user picks an element in the agent’s browser.', body: shared.startWebCaptureRequestSchema, permissions: 'tasks.edit' },
  'POST /api/captures/desktop': { summary: 'Capture a desktop element', description: 'Long request: waits for the pick on the agent’s desktop.', body: shared.startWebCaptureRequestSchema, permissions: 'tasks.edit' },
  'POST /api/captures/region': { summary: 'Mark a screen area', description: 'Long request: waits until the user drags a rectangle on the agent’s screen (wait --type:screenchange).', body: shared.startWebCaptureRequestSchema, permissions: 'tasks.edit' },
  'POST /api/captures/record/web': { summary: 'Record steps in the browser and on the desktop', description: 'Long request (up to 30 minutes): the Botream extension records clicks, text, choices, keys and pages in Chrome, the agent records clicks and keys in Windows programs, until Stop; the steps (in the order they happened) come back for the editor to turn into commands.', body: shared.startWebCaptureRequestSchema, response: shared.webRecordingResultSchema, permissions: 'tasks.edit' },
  'POST /api/captures/record/finish': { summary: 'Stop the running recording', body: shared.startWebCaptureRequestSchema, response: z.object({ stopped: z.boolean() }), permissions: 'tasks.edit' },
  'GET /api/captures/windows': { summary: 'Windows open on the agent machine', query: shared.listWindowsQuerySchema, response: shared.openWindowListSchema, permissions: 'tasks.edit' },
  'GET /api/admin/agents/registration-token': { summary: 'The agent registration token (audited)', response: shared.agentRegistrationTokenSchema, permissions: 'agents.manage' },
  'GET /api/admin/agents/installer': { summary: 'The agent installer offered for download', response: shared.agentInstallerInfoSchema, permissions: 'agents.manage' },
  'PUT /api/admin/agents/installer': { summary: 'Upload a newer agent installer', description: 'The body is the MSI (application/octet-stream), `?fileName=Botream-Agent-x.y.z.msi`. Agents with auto-update on install it when idle.', query: z.object({ fileName: z.string() }), response: shared.agentInstallerInfoSchema, permissions: 'agents.manage' },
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
  'POST /api/ai/generate-task': { summary: 'Generate task DSL from a description (AI Task Generator)', body: shared.generateTaskRequestSchema, response: shared.generateTaskResponseSchema, permissions: 'tasks.edit' },
  'POST /api/ai/refine-recording': { summary: 'Refine a recording with AI', description: 'Groups the recorded commands into steps, turns typed values into variables and repeats into loops, adds waits; element locators are never changed (a result that invents one is reported in problems).', body: shared.refineRecordingRequestSchema, response: shared.refineRecordingResponseSchema, permissions: 'tasks.edit' },
  'POST /api/ai/explore': { summary: 'Explore with AI', description: 'The model drives a browser on the agent (tray app) to do the described task; every action is recorded with its captured element. Clicks that cannot be undone wait for approval, logins are done by hand. Poll GET /api/ai/explore/{id}.', body: shared.startExploreRequestSchema, response: shared.exploreSessionSchema, status: 201, permissions: 'tasks.edit' },
  'GET /api/ai/explore/{id}': { summary: 'An exploration: progress, question, result', params: z.object({ id: z.string() }), response: shared.exploreSessionSchema, permissions: 'tasks.edit' },
  'POST /api/ai/explore/{id}/answer': { summary: 'Answer the exploration\'s question', params: z.object({ id: z.string() }), body: shared.exploreAnswerSchema, response: shared.exploreSessionSchema, permissions: 'tasks.edit' },
  'POST /api/ai/explore/{id}/stop': { summary: 'Stop an exploration (the steps so far are kept)', params: z.object({ id: z.string() }), response: shared.exploreSessionSchema, permissions: 'tasks.edit' },  'GET /api/captures/files': { summary: 'A folder (or the drives) on the agent machine', query: shared.listFilesQuerySchema, response: shared.directoryListingSchema, permissions: 'tasks.edit' },
  'POST /api/captures/path': {
    summary: 'Choose a path with the Windows dialog on the agent machine',
    description: 'Long request: waits until the user answers the Open / Save / folder dialog the agent shows; path is null when they cancel.',
    body: shared.pickPathRequestSchema,
    response: shared.pickPathResultSchema,
    permissions: 'tasks.edit',
  },
  // System
  'GET /api/system/health':{ summary: 'Liveness probe', response: shared.healthResponseSchema, public: true },
  'GET /api/system/health/details': { summary: 'SQL Server, scheduler and process health', description: '503 when the database is down.', response: shared.systemHealthSchema, permissions: 'system.view' },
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
  license: 'Administration',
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
      const description = [doc.description, doc.permissions ? `**Permissions (any of):** ${doc.permissions}` : null].filter(Boolean).join('\n\n');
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
