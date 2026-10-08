import { z } from 'zod';
import type { RoleName } from '../types/enums.js';
import { agentDtoSchema } from './execution-schemas.js';

// ─── System settings ─────────────────────────────────────────────────

export const SETTING_CATEGORIES = ['Directory (LDAP)', 'Agents', 'Executions', 'Self-healing', 'Notifications', 'Mail (SMTP)', 'AI', 'Audit'] as const;
export type SettingCategory = (typeof SETTING_CATEGORIES)[number];

interface SettingBase<T> {
  category: SettingCategory;
  label: string;
  description: string;
  defaultValue: T;
}
export interface BooleanSetting extends SettingBase<boolean> {
  type: 'boolean';
}
export interface NumberSetting extends SettingBase<number> {
  type: 'number';
  min: number;
  max: number;
  unit?: string;
}
export interface StringSetting extends SettingBase<string> {
  type: 'string';
  maxLength: number;
  placeholder?: string;
  /** `email`: one address; `emails`: comma separated addresses. */
  format?: 'email' | 'emails';
}
/** Stored encrypted and never returned by the API (only whether it is set). */
export interface SecretSetting extends SettingBase<string> {
  type: 'secret';
  maxLength: number;
}
export type SettingDefinition = BooleanSetting | NumberSetting | StringSetting | SecretSetting;

/**
 * Every global setting with its type, default and validation. Settings live in the
 * SystemSetting table; a key without a row has its default value.
 */
export const SETTING_DEFINITIONS = {
  'ldap.enabled': {
    type: 'boolean',
    category: 'Directory (LDAP)',
    label: 'Sign in with directory accounts',
    description:
      'People sign in with their Active Directory (or other LDAP) user name and password. Their Botream account is created at the first sign-in and its role follows their groups (below). Local accounts keep working.',
    defaultValue: false,
  },
  'ldap.url': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Directory server',
    description: 'ldaps://host:636 (encrypted, recommended) or ldap://host:389. Several servers may be given, separated by spaces: the next one is tried when one cannot be reached.',
    defaultValue: '',
    maxLength: 500,
    placeholder: 'ldaps://dc01.company.local:636',
  },
  'ldap.tlsVerify': {
    type: 'boolean',
    category: 'Directory (LDAP)',
    label: 'Check the server certificate',
    description: 'With ldaps://, refuse servers whose certificate is not trusted by this machine. Turn off only for a test directory with a self-signed certificate.',
    defaultValue: true,
  },
  'ldap.baseDn': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Search base',
    description: 'Where users are looked up, e.g. DC=company,DC=local or OU=Staff,DC=company,DC=local.',
    defaultValue: '',
    maxLength: 500,
    placeholder: 'DC=company,DC=local',
  },
  'ldap.domain': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Sign-in domain',
    description: 'Active Directory: the domain people sign in to, e.g. company.local (ali signs in as ali@company.local). Not needed with a lookup account.',
    defaultValue: '',
    maxLength: 255,
    placeholder: 'company.local',
  },
  'ldap.bindUser': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Lookup account',
    description: 'Optional: an account that may read the directory (its DN or user@domain). Needed for directories other than Active Directory; with Active Directory people are looked up with their own account.',
    defaultValue: '',
    maxLength: 500,
    placeholder: 'CN=svc-botream,OU=Service,DC=company,DC=local',
  },
  'ldap.bindPassword': {
    type: 'secret',
    category: 'Directory (LDAP)',
    label: 'Lookup account password',
    description: 'Stored encrypted; it is never shown again.',
    defaultValue: '',
    maxLength: 500,
  },
  'ldap.usernameAttribute': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'User name attribute',
    description: 'The attribute people sign in with: sAMAccountName for Active Directory, uid for most other directories.',
    defaultValue: 'sAMAccountName',
    maxLength: 100,
  },
  'ldap.adminGroups': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Admin groups',
    description: 'Members of these groups sign in as Admin. Group names (CN) separated by commas, or full DNs separated by semicolons; nested groups count in Active Directory.',
    defaultValue: '',
    maxLength: 2000,
    placeholder: 'Botream Admins',
  },
  'ldap.developerGroups': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Developer groups',
    description: 'Members sign in as Developer (build and run tasks).',
    defaultValue: '',
    maxLength: 2000,
    placeholder: 'Botream Developers',
  },
  'ldap.runnerGroups': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'Runner groups',
    description: 'Members sign in as Runner (run tasks and watch them).',
    defaultValue: '',
    maxLength: 2000,
    placeholder: 'Botream Operators',
  },
  'ldap.userGroups': {
    type: 'string',
    category: 'Directory (LDAP)',
    label: 'User groups',
    description: 'Members sign in as User (dashboard only). * lets every directory user in. People in none of the groups cannot sign in; the highest role of their groups applies.',
    defaultValue: '',
    maxLength: 2000,
    placeholder: 'Botream Users',
  },
  'agents.requireApproval': {
    type: 'boolean',
    category: 'Agents',
    label: 'Require approval for new agents',
    description: 'Agents connecting for the first time wait until an administrator approves them. Until then no task runs on them.',
    defaultValue: false,
  },
  'agents.autoUpdate': {
    type: 'boolean',
    category: 'Agents',
    label: 'Update agents automatically',
    description:
      'When this server offers a newer agent installer (Administration → Agents → Install an agent), installed agents download and install it themselves while no task runs.',
    defaultValue: true,
  },
  'executions.storeDebugLogs': {
    type: 'boolean',
    category: 'Executions',
    label: 'Keep debug log lines',
    description: 'When off, Debug lines sent by agents are discarded (not stored, not streamed). Info, warnings and errors are always kept.',
    defaultValue: true,
  },
  'executions.retentionDays': {
    type: 'number',
    category: 'Executions',
    label: 'Keep execution history for',
    description: 'Finished executions and their logs older than this are deleted automatically. 0 keeps them forever.',
    defaultValue: 90,
    min: 0,
    max: 3650,
    unit: 'days',
  },
  'healing.enabled': {
    type: 'boolean',
    category: 'Self-healing',
    label: 'Heal elements that are not found',
    description:
      'When a web or desktop element is not found by its selector or fallbacks, the agent looks for the most similar element (by the object properties saved at capture) and uses it when it is similar enough. Each healing is logged and suggested in the editor.',
    defaultValue: true,
  },
  'healing.threshold': {
    type: 'number',
    category: 'Self-healing',
    label: 'Minimum similarity',
    description: 'How similar an element must be to the captured one to be used instead. Below this the step fails with the best score in its message.',
    defaultValue: 90,
    min: 50,
    max: 100,
    unit: '%',
  },
  'healing.protectRiskyClicks': {
    type: 'boolean',
    category: 'Self-healing',
    label: 'Only suggest for clicks that cannot be undone',
    description:
      'A click, double click or submit on an element labelled Delete, Remove, Send, Submit, Approve, Confirm, Pay, Transfer… (also Sil, Gönder, Onayla, Öde…) is never healed: the most similar element is only suggested and the step fails.',
    defaultValue: true,
  },
  'healing.driftWarning': {
    type: 'number',
    category: 'Self-healing',
    label: 'Report elements changed below',
    description:
      'Selector health: an element that was found but is less similar than this to the captured one is reported as drifting, before its selector breaks. Visible text and values are not compared (they are the data).',
    defaultValue: 95,
    min: 50,
    max: 100,
    unit: '%',
  },
  'audit.retentionDays': {
    type: 'number',
    category: 'Audit',
    label: 'Keep audit log for',
    description: 'Audit entries older than this are deleted automatically. 0 keeps them forever; otherwise at least 30 days.',
    defaultValue: 0,
    min: 0,
    max: 3650,
    unit: 'days',
  },
  'notifications.scheduleFailureEmails': {
    type: 'string',
    category: 'Notifications',
    label: 'Email when a scheduled run fails',
    description: 'Comma separated addresses that get an email whenever a run started by a schedule fails. Needs the mail settings below.',
    defaultValue: '',
    maxLength: 1000,
    placeholder: 'ops@company.com, lead@company.com',
    format: 'emails',
  },
  'notifications.selectorHealthEmails': {
    type: 'string',
    category: 'Notifications',
    label: 'Daily selector health report',
    description:
      'Comma separated addresses that get a daily email listing the selectors that are broken, healed, found by a fallback or drifting (sent only when there are any). Needs the mail settings below.',
    defaultValue: '',
    maxLength: 1000,
    placeholder: 'rpa-team@company.com',
    format: 'emails',
  },
  'notifications.selectorHealthHour': {
    type: 'number',
    category: 'Notifications',
    label: 'Send the selector health report at',
    description: 'Hour of the day (server time, 0–23) when the daily report covering the last 24 hours is sent.',
    defaultValue: 6,
    min: 0,
    max: 23,
    unit: 'h',
  },
  'smtp.host': {
    type: 'string',
    category: 'Mail (SMTP)',
    label: 'SMTP server',
    description: 'Host name of the mail server the platform sends notifications through.',
    defaultValue: '',
    maxLength: 255,
    placeholder: 'smtp.company.com',
  },
  'smtp.port': {
    type: 'number',
    category: 'Mail (SMTP)',
    label: 'Port',
    description: 'Usually 587 (STARTTLS) or 465 (TLS).',
    defaultValue: 587,
    min: 1,
    max: 65535,
  },
  'smtp.secure': {
    type: 'boolean',
    category: 'Mail (SMTP)',
    label: 'Use TLS from the start',
    description: 'On for port 465. Off uses STARTTLS when the server offers it.',
    defaultValue: false,
  },
  'smtp.username': {
    type: 'string',
    category: 'Mail (SMTP)',
    label: 'Username',
    description: 'Leave empty when the server does not need authentication.',
    defaultValue: '',
    maxLength: 255,
  },
  'smtp.password': {
    type: 'secret',
    category: 'Mail (SMTP)',
    label: 'Password',
    description: 'Stored encrypted; it is never shown again.',
    defaultValue: '',
    maxLength: 500,
  },
  'smtp.from': {
    type: 'string',
    category: 'Mail (SMTP)',
    label: 'Sender address',
    description: 'The From address of notification emails.',
    defaultValue: '',
    maxLength: 255,
    placeholder: 'robots@company.com',
    format: 'email',
  },
  'ai.baseUrl': {
    type: 'string',
    category: 'AI',
    label: 'API base URL',
    description: 'An OpenAI-compatible chat completions API, e.g. NVIDIA build (https://integrate.api.nvidia.com/v1) or OpenAI (https://api.openai.com/v1).',
    defaultValue: 'https://integrate.api.nvidia.com/v1',
    maxLength: 500,
    placeholder: 'https://integrate.api.nvidia.com/v1',
  },
  'ai.apiKey': {
    type: 'secret',
    category: 'AI',
    label: 'API key',
    description: 'Stored encrypted; it is never shown again. Needed for the AI Task Generator in the editor.',
    defaultValue: '',
    maxLength: 500,
  },
  'ai.model': {
    type: 'string',
    category: 'AI',
    label: 'Model',
    description:
      'Model name as the provider spells it. On NVIDIA build, nvidia/nemotron-3-super-120b-a12b answers in seconds; some models (e.g. z-ai/glm-5.3) queue requests for several minutes.',
    defaultValue: 'nvidia/nemotron-3-super-120b-a12b',
    maxLength: 200,
    placeholder: 'nvidia/nemotron-3-super-120b-a12b',
  },
  'ai.sendScreenshots': {
    type: 'boolean',
    category: 'AI',
    label: 'Send failure screenshots to the model',
    description:
      'Failure analysis also sends the screenshot taken when the run failed (needs a model that reads images). Screens may show personal data: leave off unless the model runs on your own servers.',
    defaultValue: false,
  },
  'ai.exploreScreenshots': {
    type: 'boolean',
    category: 'AI',
    label: 'Show the page to the model while exploring',
    description:
      'The AI Task Generator also sends a picture of the browser, with the element numbers drawn on it, at every step. Models that read images (e.g. GPT-4o, Llama 3.2 Vision, Qwen-VL) then recognise the page far better; with other models it goes on without pictures by itself.',
    defaultValue: true,
  },
  'ai.taskCommands': {
    type: 'boolean',
    category: 'AI',
    label: 'Allow the ai command in tasks',
    description:
      'Tasks may send text, documents and pictures to the model with the ai command (ask, extract, classify). Every call is in the audit log. Turn off when task data must not reach the model.',
    defaultValue: true,
  },
  'ai.timeoutSeconds': {
    type: 'number',
    category: 'AI',
    label: 'Timeout',
    description: 'How long to wait for one answer. Busy free endpoints can take minutes before they start answering.',
    defaultValue: 600,
    min: 30,
    max: 1800,
    unit: 'seconds',
  },
  'ai.maxTokens': {
    type: 'number',
    category: 'AI',
    label: 'Maximum answer length',
    description: 'Upper limit of tokens the model may generate for one task. Thinking models spend part of it on reasoning before the code, so keep it generous.',
    defaultValue: 16384,
    min: 256,
    max: 65536,
    unit: 'tokens',
  },
} as const satisfies Record<string, SettingDefinition>;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;
export const SETTING_KEYS = Object.keys(SETTING_DEFINITIONS) as SettingKey[];

type ValueOf<D> = D extends { type: 'boolean' } ? boolean : D extends { type: 'number' } ? number : string;
export type SettingValues = { [K in SettingKey]: ValueOf<(typeof SETTING_DEFINITIONS)[K]> };

const emailSchema = z.string().email('Enter a valid email address');

/** The zod schema of one setting's value. */
export function settingValueSchema(definition: SettingDefinition): z.ZodType<boolean | number | string> {
  switch (definition.type) {
    case 'boolean':
      return z.boolean();
    case 'number':
      return z.number().int().min(definition.min).max(definition.max);
    case 'secret':
      return z.string().max(definition.maxLength);
    case 'string': {
      const text = z.string().trim().max(definition.maxLength);
      if (definition.format === 'email') return text.refine((value) => value === '' || emailSchema.safeParse(value).success, 'Enter a valid email address');
      if (definition.format === 'emails') {
        return text.refine(
          (value) => splitEmails(value).every((address) => emailSchema.safeParse(address).success),
          'Enter valid email addresses separated by commas',
        );
      }
      return text;
    }
  }
}

export function splitEmails(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

// ─── Directory sign-in ───────────────────────────────────────────────

/** Body of POST /settings/directory/test: an account to try with the saved directory settings. */
export const directoryTestRequestSchema = z.object({
  username: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(500),
});
export type DirectoryTestRequest = z.infer<typeof directoryTestRequestSchema>;

/** What the directory says about the account; nothing is created or changed. */
export const directoryTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  user: z
    .object({
      username: z.string(),
      email: z.string().nullable(),
      firstName: z.string().nullable(),
      lastName: z.string().nullable(),
      dn: z.string(),
      groups: z.array(z.string()),
      role: z.enum(['Admin', 'Developer', 'Runner', 'User']).nullable(),
    })
    .nullable(),
});
export type DirectoryTestResult = z.infer<typeof directoryTestResultSchema>;

// ─── AI task generator ──────────────────────────────────────────────

export const AI_GENERATE_MODES = ['append', 'replace'] as const;

/** Body of POST /ai/generate-task. */
export const generateTaskRequestSchema = z.object({
  /** What the task should do, in the user's words. */
  prompt: z.string().trim().min(1, 'Describe what the task should do').max(4000),
  /** The task's current DSL, so generated code can build on its variables (append). */
  currentCode: z.string().max(100_000).default(''),
  mode: z.enum(AI_GENERATE_MODES).default('append'),
});
export type GenerateTaskRequest = z.input<typeof generateTaskRequestSchema>;

export const generateTaskResponseSchema = z.object({
  /** Generated DSL (only the new commands when appending). */
  code: z.string(),
  /** Problems still in the code after the model was asked to fix them; empty when it is valid. */
  problems: z.array(z.string()),
  model: z.string(),
});

/** Body of POST /ai/refine-recording: the commands a recording became, as DSL text. */
export const refineRecordingRequestSchema = z.object({
  code: z.string().trim().min(1).max(100_000),
  /** What the recording is for (the generator's prompt), to name steps and inputs. */
  goal: z.string().trim().max(4000).optional(),
  /** Variables the task already has: refined code reuses them instead of declaring them again. */
  existingVariables: z.array(z.string().max(100)).max(500).default([]),
});
export type RefineRecordingRequest = z.input<typeof refineRecordingRequestSchema>;

export const refineRecordingResponseSchema = z.object({
  code: z.string(),
  /** Remaining problems (invalid DSL, invented elements): the client then offers the recording as it was. */
  problems: z.array(z.string()),
  /** What the model changed, one short line each. */
  changes: z.array(z.string()),
  model: z.string(),
});
export type RefineRecordingResponse = z.infer<typeof refineRecordingResponseSchema>;export type GenerateTaskResponse = z.infer<typeof generateTaskResponseSchema>;

export const settingDtoSchema = z.object({
  key: z.string(),
  /** Null for secrets (see `hasValue`). */
  value: z.union([z.boolean(), z.number(), z.string()]).nullable(),
  hasValue: z.boolean(),
  isDefault: z.boolean(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().nullable(),
});
export type SettingDto = z.infer<typeof settingDtoSchema>;
export const settingListSchema = z.array(settingDtoSchema);

/**
 * Changed settings only. For a secret, an empty string clears it; leaving it out keeps it.
 * Values are validated against their definitions on the server.
 */
export const updateSettingsRequestSchema = z.object({
  values: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
});
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;

export const testEmailRequestSchema = z.object({ to: emailSchema });
export type TestEmailRequest = z.infer<typeof testEmailRequestSchema>;

export const retentionResultSchema = z.object({
  executionsDeleted: z.number().int(),
  logsDeleted: z.number().int(),
  auditEntriesDeleted: z.number().int(),
});
export type RetentionResult = z.infer<typeof retentionResultSchema>;

// ─── Agents ──────────────────────────────────────────────────────────

export const AGENT_APPROVAL_STATUSES = ['Pending', 'Approved', 'Rejected'] as const;
export type AgentApprovalStatus = (typeof AGENT_APPROVAL_STATUSES)[number];

export const adminAgentDtoSchema = agentDtoSchema.extend({
  machineKeyHint: z.string(),
  isActive: z.boolean(),
  groups: z.array(z.object({ id: z.number().int(), name: z.string() })),
  executionCount: z.number().int(),
  createdAt: z.string(),
});
export type AdminAgentDto = z.infer<typeof adminAgentDtoSchema>;
export const adminAgentListSchema = z.array(adminAgentDtoSchema);

/** The shared secret agents register with (null: not configured, agents are refused). */
export const agentRegistrationTokenSchema = z.object({ token: z.string().nullable() });
export type AgentRegistrationTokenDto = z.infer<typeof agentRegistrationTokenSchema>;

/**
 * The agent installer's "Test" button: is this the Botream server, is the token right and can this
 * machine use the name. Public (the installer has no user), rate limited; the token is the proof.
 */
export const agentInstallationCheckRequestSchema = z.object({
  token: z.string().min(1).max(512),
  name: z.string().trim().min(1).max(100),
  /** The machine's existing identity (reinstall or upgrade), so its own name counts as free. */
  machineKey: z.string().max(255).optional(),
});
export type AgentInstallationCheckRequest = z.infer<typeof agentInstallationCheckRequestSchema>;

export const agentInstallationCheckResponseSchema = z.object({
  /** False when another machine already uses the name. */
  nameAvailable: z.boolean(),
  /** New agents wait for an administrator's approval before they get tasks. */
  requiresApproval: z.boolean(),
});
export type AgentInstallationCheckResponse = z.infer<typeof agentInstallationCheckResponseSchema>;

export const agentInstallerSchema = z.object({
  fileName: z.string(),
  /** x.y.z, from the file name. */
  version: z.string(),
  /** Relative to the server, e.g. /downloads/Botream-Agent-0.1.0.msi */
  url: z.string(),
  sizeBytes: z.number().int(),
});
export type AgentInstallerDto = z.infer<typeof agentInstallerSchema>;

/** The agent installer (MSI) this server offers for download, if it has one. */
export const agentInstallerInfoSchema = z.object({ installer: agentInstallerSchema.nullable() });
export type AgentInstallerInfoDto = z.infer<typeof agentInstallerInfoSchema>;

/**
 * What installed agents poll to update themselves. Public like the download itself; the SHA-256
 * lets the agent verify the file before its service installs it.
 */
export const agentUpdateInfoSchema = z.object({
  autoUpdate: z.boolean(),
  installer: agentInstallerSchema.extend({ sha256: z.string() }).nullable(),
});
export type AgentUpdateInfoDto = z.infer<typeof agentUpdateInfoSchema>;

export const updateAgentRequestSchema = z
  .object({
    approvalStatus: z.enum(AGENT_APPROVAL_STATUSES).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((body) => body.approvalStatus !== undefined || body.isActive !== undefined, 'Nothing to change');
export type UpdateAgentRequest = z.infer<typeof updateAgentRequestSchema>;

export const agentGroupDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  agents: z.array(z.object({ id: z.number().int(), name: z.string() })),
  scheduleCount: z.number().int(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type AgentGroupDto = z.infer<typeof agentGroupDtoSchema>;
export const agentGroupListSchema = z.array(agentGroupDtoSchema);

export const saveAgentGroupRequestSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  description: z.string().trim().max(500).nullable().optional(),
  agentIds: z.array(z.number().int().positive()).max(500).default([]),
});
export type SaveAgentGroupRequest = z.input<typeof saveAgentGroupRequestSchema>;

// ─── Audit log ───────────────────────────────────────────────────────

export const listAuditLogsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  userId: z.coerce.number().int().positive().optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(100).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  /** Matches the entity id or the details text. */
  search: z.string().trim().max(100).optional(),
});
export type ListAuditLogsQuery = z.input<typeof listAuditLogsQuerySchema>;

export const auditLogDtoSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  userId: z.number().int().nullable(),
  username: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
  ipAddress: z.string().nullable(),
});
export type AuditLogDto = z.infer<typeof auditLogDtoSchema>;

export const paginatedAuditLogsSchema = z.object({
  items: z.array(auditLogDtoSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type PaginatedAuditLogs = z.infer<typeof paginatedAuditLogsSchema>;

export const auditFacetsSchema = z.object({
  actions: z.array(z.string()),
  entityTypes: z.array(z.string()),
});
export type AuditFacets = z.infer<typeof auditFacetsSchema>;

// ─── Roles ───────────────────────────────────────────────────────────

export const updateRoleRequestSchema = z.object({
  description: z.string().trim().max(255).nullable(),
});
export type UpdateRoleRequest = z.infer<typeof updateRoleRequestSchema>;

export interface RoleCapability {
  area: string;
  capability: string;
  roles: readonly RoleName[];
}

/**
 * What each role may do. Roles are built in: this table documents the checks the server
 * enforces and is shown on the Roles page.
 */
export const ROLE_CAPABILITIES: readonly RoleCapability[] = [
  { area: 'Tasks', capability: 'Create, edit and delete tasks and folders', roles: ['Admin', 'Developer'] },
  { area: 'Tasks', capability: 'Capture web and desktop elements', roles: ['Admin', 'Developer'] },
  { area: 'Executions', capability: 'Start and stop task runs', roles: ['Admin', 'Developer', 'Runner'] },
  { area: 'Executions', capability: 'See every execution and its live log', roles: ['Admin', 'Developer'] },
  { area: 'Executions', capability: 'See the executions they started', roles: ['Admin', 'Developer', 'Runner'] },
  { area: 'Schedules', capability: 'Create, change and run schedules (API)', roles: ['Admin', 'Developer', 'Runner'] },
  { area: 'Schedules', capability: 'Schedules page in the web UI', roles: ['Admin', 'Developer'] },
  { area: 'Vaults', capability: 'Create vaults and grant access to them', roles: ['Admin'] },
  { area: 'Vaults', capability: 'Use or manage credentials (per vault grant)', roles: ['Admin', 'Developer', 'Runner'] },
  { area: 'Vaults', capability: 'Access every vault without a grant', roles: ['Admin'] },
  { area: 'Administration', capability: 'Manage users and roles', roles: ['Admin'] },
  { area: 'Administration', capability: 'Approve agents and manage agent groups', roles: ['Admin'] },
  { area: 'Administration', capability: 'System settings, audit log and system health', roles: ['Admin'] },
  { area: 'Account', capability: 'Sign in and see the dashboard', roles: ['Admin', 'Developer', 'Runner', 'User'] },
];

// ─── System health ───────────────────────────────────────────────────

export const HEALTH_STATES = ['ok', 'degraded', 'down', 'disabled'] as const;
export type HealthState = (typeof HEALTH_STATES)[number];

const componentHealthSchema = z.object({
  status: z.enum(HEALTH_STATES),
  latencyMs: z.number().nullable(),
  message: z.string().nullable(),
});
export type ComponentHealth = z.infer<typeof componentHealthSchema>;

export const systemHealthSchema = z.object({
  status: z.enum(HEALTH_STATES),
  checkedAt: z.string(),
  database: componentHealthSchema,
  process: z.object({
    nodeVersion: z.string(),
    platform: z.string(),
    pid: z.number().int(),
    uptimeSeconds: z.number(),
    memory: z.object({ rssBytes: z.number(), heapUsedBytes: z.number(), heapTotalBytes: z.number() }),
    cpuPercent: z.number(),
    eventLoopDelayMs: z.number(),
  }),
  realtime: z.object({ connectedAgents: z.number().int(), monitorClients: z.number().int() }),
  /** Runs schedules (inside the API server, on SQL Server). */
  scheduler: componentHealthSchema.extend({ activeSchedules: z.number().int() }),
});
export type SystemHealth = z.infer<typeof systemHealthSchema>;
