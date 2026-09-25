export const APP_NAME = 'Task1';

/** System roles, seeded in the database. */
export const ROLE_NAMES = ['Admin', 'Developer', 'Runner', 'User'] as const;

/** Variable types supported by the DSL (`set --type:<type>`). */
export const VARIABLE_TYPES = [
  'string',
  'number',
  'boolean',
  'window',
  'browser',
  'list',
  'dictionary',
  'datatable',
  'datetime',
  'file',
  'record',
  'credential',
] as const;

/** Log levels used by the `log` command and execution logs. */
export const LOG_LEVELS = ['debug', 'info', 'warning', 'error'] as const;

/** Command palette categories shown in the IDE. */
export const COMMAND_CATEGORIES = [
  'General',
  'Flow Control',
  'Web',
  'Desktop',
  'Data',
  'Communication',
  'System',
] as const;
