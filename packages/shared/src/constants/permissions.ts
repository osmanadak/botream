/**
 * Feature permissions. A role is a checklist of these; a user may do what any of their roles
 * allows. The server checks them on every request; the web UI uses them to show pages and buttons.
 * The built-in Admin role always has every permission, including ones added later.
 */
export const PERMISSIONS = [
  // Tasks
  'tasks.edit', // create, edit, delete tasks and folders; capture, recorder, AI generator, healing suggestions
  'tasks.debug', // debug, run local copies, run selected blocks
  'tasks.run', // start runs (Run dialog / API), see the tasks they may run in the run picker
  'tasks.releaseLocks', // release another user's lock on a task
  // Runs and automation
  'executions.viewAll', // see every run (otherwise only the runs they started); live monitor
  'schedules.manage', // schedules
  'triggers.manage', // event triggers
  'queues.manage', // create/edit queues, add and change items (everyone with tasks.run can see queues)
  'globals.manage', // global values page (read and write)
  // Credentials
  'vaults.readAll', // read every vault
  'vaults.manage', // create/edit/delete vaults and their access grants (full access to all)
  // Administration
  'users.manage', // users and roles
  'agents.manage', // agents, agent groups, registration token, installers, updates, wake
  'settings.manage', // system settings, directory settings and test
  'audit.view', // audit log
  'system.view', // system health details
  'performance.view', // performance page, export, business units
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** The built-in role with every permission: it cannot be renamed, changed or deleted. */
export const ADMIN_ROLE_NAME = 'Admin';

export interface PermissionInfo {
  key: Permission;
  /** English label (the web UI translates it). */
  label: string;
  /** One line on what it allows. */
  description: string;
}

export interface PermissionGroup {
  key: 'tasks' | 'runs' | 'credentials' | 'administration';
  label: string;
  permissions: readonly PermissionInfo[];
}

/** The permissions as the Roles page shows them, in groups. Every permission is in exactly one group. */
export const PERMISSION_GROUPS: readonly PermissionGroup[] = [
  {
    key: 'tasks',
    label: 'Tasks',
    permissions: [
      { key: 'tasks.edit', label: 'Edit tasks', description: 'Create, edit and delete tasks and folders; capture elements, record, use the AI generator and healing suggestions.' },
      { key: 'tasks.debug', label: 'Debug tasks', description: 'Debug tasks, run local copies and run selected blocks from the editor.' },
      { key: 'tasks.run', label: 'Run tasks', description: 'Start runs from the Run dialog or the API, see their own runs, queues and agents.' },
      { key: 'tasks.releaseLocks', label: 'Release task locks', description: "Release another user's lock on a pulled task (their local changes are discarded)." },
    ],
  },
  {
    key: 'runs',
    label: 'Runs and automation',
    permissions: [
      { key: 'executions.viewAll', label: 'See all runs', description: 'See every run and its live log, not only the runs they started.' },
      { key: 'schedules.manage', label: 'Manage schedules', description: 'Create, change, delete and run schedules.' },
      { key: 'triggers.manage', label: 'Manage triggers', description: 'Create, change and delete event triggers.' },
      { key: 'queues.manage', label: 'Manage queues', description: 'Create, change and delete work queues; add, retry and delete their items.' },
      { key: 'globals.manage', label: 'Manage global values', description: 'See and change the global values tasks use ($Global.Name$).' },
    ],
  },
  {
    key: 'credentials',
    label: 'Credentials',
    permissions: [
      { key: 'vaults.readAll', label: 'Use every vault', description: 'Read every vault and use its credentials without a grant.' },
      { key: 'vaults.manage', label: 'Manage vaults', description: 'Create, change and delete vaults, their credentials and who may use them.' },
    ],
  },
  {
    key: 'administration',
    label: 'Administration',
    permissions: [
      { key: 'users.manage', label: 'Manage users and roles', description: 'Create and change users, their roles and the roles themselves.' },
      { key: 'agents.manage', label: 'Manage agents', description: 'Approve and change agents and agent groups, the registration token, installers and updates.' },
      { key: 'settings.manage', label: 'Manage settings', description: 'Change system settings and directory sign-in.' },
      { key: 'audit.view', label: 'See the audit log', description: 'Search the audit log.' },
      { key: 'system.view', label: 'See system health', description: 'See SQL Server, scheduler and process health details.' },
      { key: 'performance.view', label: 'See performance', description: 'See and export the performance report and manage business units.' },
    ],
  },
];

export interface DefaultRole {
  name: string;
  description: string;
  /** The Admin role: every permission; cannot be renamed, changed or deleted. */
  isSystem: boolean;
  permissions: readonly Permission[];
}

/** The roles a new installation starts with (all but Admin may be changed or deleted). */
export const DEFAULT_ROLES: readonly DefaultRole[] = [
  { name: ADMIN_ROLE_NAME, description: 'System Administrator with full access', isSystem: true, permissions: PERMISSIONS },
  {
    name: 'Developer',
    description: 'Builds, debugs and runs tasks and their automation',
    isSystem: false,
    permissions: ['tasks.edit', 'tasks.debug', 'tasks.run', 'executions.viewAll', 'schedules.manage', 'triggers.manage', 'queues.manage', 'globals.manage', 'vaults.readAll'],
  },
  { name: 'Runner', description: 'Runs tasks and watches their own runs', isSystem: false, permissions: ['tasks.run'] },
  { name: 'User', description: 'Dashboard and Inbox only', isSystem: false, permissions: [] },
];
