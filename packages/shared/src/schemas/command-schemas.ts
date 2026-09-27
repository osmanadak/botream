import { z } from 'zod';
import { CLAUSE_NAMES, COMMAND_NAMES } from '../dsl/command-definitions.js';
import { validateCommands } from '../dsl/validator.js';
import type { Command, CommandClause } from '../types/commands.js';

const paramsSchema = z.record(z.string(), z.string());
const lineSchema = z.number().int().positive().optional();

export const commandClauseSchema: z.ZodType<CommandClause> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    type: z.enum(CLAUSE_NAMES),
    params: paramsSchema,
    line: lineSchema,
    body: z.array(commandSchema),
  }),
);

/** Structural shape of one command node. */
export const commandSchema: z.ZodType<Command> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    type: z.enum(COMMAND_NAMES),
    params: paramsSchema,
    line: lineSchema,
    disabled: z.boolean().optional(),
    body: z.array(commandSchema).optional(),
    branches: z.array(commandClauseSchema).optional(),
  }),
);

/**
 * A complete, executable command tree: correct shape and every command valid against its definition.
 * The server uses this before saving a task version or dispatching it to an agent.
 */
export const commandListSchema = z.array(commandSchema).superRefine((commands, context) => {
  for (const diagnostic of validateCommands(commands)) {
    if (diagnostic.severity !== 'error') continue;
    context.addIssue({
      code: 'custom',
      message: diagnostic.message,
      path: diagnostic.commandId ? [diagnostic.commandId] : [],
    });
  }
});
