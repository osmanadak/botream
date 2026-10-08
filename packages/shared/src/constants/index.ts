export const APP_NAME = 'Botream';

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

/** Command palette groups shown in the IDE, in palette order: commands that work together share one. */
export const COMMAND_CATEGORIES = [
  'Variables',
  'Condition',
  'Loop',
  'Flow Control',
  'Error Handling',
  'Wait & Delay',
  'Messages & Logs',
  'Web',
  'Desktop',
  'SAP',
  'Data',
  'Files & Folders',
  'Email & API',
  'Scripts & Programs',
  'AI',
] as const;
