import type { Command, CommandParams } from '../types/commands.js';
import { COMMAND_DEFINITIONS } from './command-definitions.js';
import { findInTree } from './data-tables.js';

/** Agents that announce it sign in to mail servers with a typed-in --username and --password. */
export const MAIL_LOGIN_CAPABILITY = 'mail-login';

/**
 * The first mail command or mail loop that signs in with --username/--password, for agents without
 * MAIL_LOGIN_CAPABILITY (they would ignore the params and fail asking for --credential).
 */
export function mailLoginNeedingNewAgent(commands: readonly Command[]): string | null {
  return findInTree(commands, (command) => {
    const isMail = command.type === 'mail' || (command.type === 'loop' && command.params.type === 'mail');
    if (!isMail || (command.params.username === undefined && command.params.password === undefined)) return null;
    return `${command.type === 'mail' ? `mail --action:${command.params.action ?? ''}` : 'loop --type:mail'} with --username and --password`;
  });
}

/** Agents that announce it send `mail --action:send` without --smtp through the server's mail settings. */
export const SERVER_MAIL_CAPABILITY = 'server-mail';

/** Params of `mail --action:send` that only apply to an own SMTP server (--smtp). */
export const SERVER_MAIL_OWN_SMTP_PARAMS = ['port', 'vault', 'credential', 'username', 'password', 'security', 'ssl', 'ignoresslerrors', 'authtype', 'tenant', 'mailbox'] as const;

/** The first `mail --action:send` without --smtp, for agents without SERVER_MAIL_CAPABILITY. */
export function serverMailNeedingNewAgent(commands: readonly Command[]): string | null {
  return findInTree(commands, (command) =>
    command.type === 'mail' && command.params.action === 'send' && command.params.smtp === undefined ? 'mail --action:send with the mail settings of the server (no --smtp)' : null,
  );
}

/** Agents that announce it run `file --action:tobase64` and `file --action:frombase64`. */
export const FILE_BASE64_CAPABILITY = 'file-base64';

/** The first file Base64 action, for agents without FILE_BASE64_CAPABILITY. */
export function fileBase64NeedingNewAgent(commands: readonly Command[]): string | null {
  return findInTree(commands, (command) =>
    command.type === 'file' && (command.params.action === 'tobase64' || command.params.action === 'frombase64') ? `file --action:${command.params.action}` : null,
  );
}

/** Params of `loop --type:mail` that belong to the loop itself rather than to the mailbox read. */
const LOOP_OWN_PARAMS = new Set(['type', 'variable', 'index']);

/**
 * The params `loop --type:mail` hands to `mail --action:read`: the mailbox, the filters, --max and
 * --markread (taken from the loop's mail variant, so a param added there goes along).
 */
const MAIL_READ_PARAMS: ReadonlySet<string> = new Set(
  (COMMAND_DEFINITIONS.loop.discriminator?.variants.mail?.params ?? []).map((param) => param.name).filter((name) => !LOOP_OWN_PARAMS.has(name)),
);

/** Prefix of the variable that holds the messages of a `loop --type:mail` while it runs. */
export const MAIL_LOOP_VARIABLE_PREFIX = '_botreamMail_';

/** The variable a mail loop's messages are read into: unique per loop (derived from its id). */
export function mailLoopVariable(command: Pick<Command, 'id'>): string {
  return `${MAIL_LOOP_VARIABLE_PREFIX}${command.id.replace(/[^A-Za-z0-9_]/g, '')}`;
}

/**
 * `loop --type:mail` as the two commands every agent runs: `mail --action:read` with the loop's
 * mailbox, filters, --max and --markread into a hidden list variable, then `loop --type:list` over
 * it with the loop's --variable, --index, measuring params and body. Both keep the loop's id and
 * line, so logs, errors, the debugger's position and breakpoints point at the loop's line (a
 * breakpoint there stops twice: before the messages are read and before the rounds).
 */
function mailLoopToReadAndList(command: Command): Command[] {
  const hidden = mailLoopVariable(command);
  const readParams: CommandParams = { action: 'read' };
  const loopParams: CommandParams = { type: 'list', list: `$${hidden}$` };
  for (const [name, value] of Object.entries(command.params)) {
    if (MAIL_READ_PARAMS.has(name)) readParams[name] = value;
    else if (name !== 'type') loopParams[name] = value;
  }
  readParams.output = hidden;
  const shared = {
    id: command.id,
    ...(command.line !== undefined ? { line: command.line } : {}),
    ...(command.disabled ? { disabled: true } : {}),
  };
  return [
    { ...shared, type: 'mail', params: readParams },
    { ...shared, type: 'loop', params: loopParams, body: command.body ?? [] },
  ];
}

/**
 * The tree as agents run it: every `loop --type:mail` becomes `mail --action:read` followed by
 * `loop --type:list` (see mailLoopToReadAndList), so every agent that knows mail runs it. Only for
 * dispatch; the stored task keeps the mail loop. Apply after withCanonicalLineNumbers.
 */
export function withMailLoopsAsRead(commands: readonly Command[]): Command[] {
  return commands.flatMap((command) => {
    const inner: Command = {
      ...command,
      ...(command.body ? { body: withMailLoopsAsRead(command.body) } : {}),
      ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: withMailLoopsAsRead(clause.body) })) } : {}),
    };
    return command.type === 'loop' && command.params.type === 'mail' ? mailLoopToReadAndList(inner) : [inner];
  });
}
