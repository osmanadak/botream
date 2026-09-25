import type {
  COMMAND_CATEGORIES,
  LOG_LEVELS,
  ROLE_NAMES,
  VARIABLE_TYPES,
} from '../constants/index.js';

export type RoleName = (typeof ROLE_NAMES)[number];

export type VariableType = (typeof VARIABLE_TYPES)[number];
export type LogLevel = (typeof LOG_LEVELS)[number];
export type CommandCategory = (typeof COMMAND_CATEGORIES)[number];
