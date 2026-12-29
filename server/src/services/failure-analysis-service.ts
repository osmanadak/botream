import { serializeDsl, withCanonicalLineNumbers, type Command, type FailureAnalysis } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { AiClient, ChatContent } from './ai-client.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { ExecutionService } from './execution-service.js';
import type { SettingsService } from './settings-service.js';
import { parseStoredCommands } from './task-service.js';

/** Log lines before the failure the model reads. */
const LOG_LINES = 40;
/** Characters of the variables (as JSON) the model reads. */
const VARIABLES_LIMIT = 6000;
/** Characters of the failing command (a block with its body can be long). */
const COMMAND_LIMIT = 2000;
/** Variable names that look secret: their values never leave the server, even when the agent did not mask them. */
const SECRET_NAME = /pass|pwd|secret|token|apikey|api_key|credential|private/i;

const SYSTEM_PROMPT = `You help people who build automations with Botream, an RPA platform. A task run has failed; explain why and how to fix it.
Botream tasks are written in a line-based DSL: \`command --param:value\`, variables are written $name$ (record fields $row.Field$), blocks are if/endif, loop/endloop, try/catch/finally/endtry.
Useful tools for fixes: wait --type:element|elementgone|pageload|windowexists|screenchange (wait for the application), --timeout and --retry on element commands, try/catch around steps that may fail, throw --type:business for rule violations, capture/desktop --anchor and --fallback to find elements again, re-capturing an element in the editor, credential variables from vaults for passwords.
Answer in plain text (no Markdown headings, no code fences), at most about 200 words, in three parts:
What happened: one or two sentences.
Likely cause: one or two sentences; say so when the information is not enough to be sure.
How to fix: two to four lines starting with "- ", concrete (which command, which parameter, what to add).`;

/**
 * Explains a failed run with the configured AI model: the error, the failing command, the last
 * log lines, the variables (secrets left out), self-healing attempts and, when allowed in the
 * settings, the screen picture. The answer is kept with the run's failure details.
 */
export class FailureAnalysisService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly executions: ExecutionService,
    private readonly ai: AiClient,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async analyze(executionId: string, language: string | undefined, actor: AuthUser, ipAddress: string): Promise<FailureAnalysis> {
    const visible = await this.executions.getVisible(executionId, actor);
    if (visible.status !== 'Failed') throw AppError.badRequest('Only failed runs can be analyzed');
    const config = await this.ai.config('Failure analysis');

    const id = BigInt(executionId);
    const execution = await this.prisma.execution.findUniqueOrThrow({
      where: { id },
      select: { errorMessage: true, task: { select: { name: true } }, taskVersion: { select: { commandsJson: true, syntaxVersion: true } }, failure: true },
    });
    const logs = await this.prisma.executionLog.findMany({ where: { executionId: id }, orderBy: { id: 'desc' }, take: LOG_LINES, select: { logLevel: true, message: true, lineNumber: true } });
    const healings = await this.prisma.healingEvent.findMany({ where: { executionId: id }, select: { line: true, original: true, healed: true, score: true } });
    const failure = execution.failure;
    const command = failure?.line && execution.taskVersion ? commandAtLine(parseStoredCommands(execution.taskVersion), failure.line) : null;

    const facts = [
      `Task: ${execution.task.name}`,
      `Error: ${execution.errorMessage ?? 'unknown'}`,
      failure?.errorType ? `Error type: ${failure.errorType}` : null,
      failure?.line ? `Failing line: ${failure.line}${failure.commandType ? ` (${failure.commandType})` : ''}` : null,
      command ? `Failing command:\n${truncate(serializeDsl([command]), COMMAND_LIMIT)}` : null,
      logs.length > 0
        ? `Last log lines (oldest first):\n${logs
            .reverse()
            .map((log) => `[${log.logLevel}]${log.lineNumber ? ` line ${log.lineNumber}` : ''} ${truncate(log.message, 400)}`)
            .join('\n')}`
        : null,
      healings.length > 0
        ? `Self-healing during the run:\n${healings.map((healing) => `- line ${healing.line ?? '?'}: ${healing.original} → ${healing.healed} (${Math.round(healing.score * 100)}% similar)`).join('\n')}`
        : null,
      failure?.variablesJson ? `Variables at the failure (JSON, secrets left out):\n${truncate(redactVariables(failure.variablesJson), VARIABLES_LIMIT)}` : null,
    ].filter((part): part is string => part !== null);

    const text = `${facts.join('\n\n')}\n\nWrite the answer in ${languageName(language)}.`;
    const sendPicture = failure?.imageData && failure.imageContentType && (await this.settings.getMany(['ai.sendScreenshots']))['ai.sendScreenshots'];
    const content: ChatContent = sendPicture
      ? [
          { type: 'text', text: `${text}\n\nThe screen when the run failed is attached.` },
          { type: 'image_url', image_url: { url: `data:${failure.imageContentType};base64,${Buffer.from(failure.imageData!).toString('base64')}` } },
        ]
      : text;

    const answer = await this.ai.complete(config, [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content },
    ]);
    const analysis = answer.content.trim();
    const analyzedAt = new Date();
    await this.prisma.executionFailure.upsert({
      where: { executionId: id },
      create: { executionId: id, analysis, analysisModel: config.model, analyzedAt },
      update: { analysis, analysisModel: config.model, analyzedAt },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.aiAnalyzeFailure,
      entityType: 'Execution',
      entityId: executionId,
      // What went to the model, not its content.
      details: { model: config.model, screenshot: Boolean(sendPicture), logLines: logs.length },
      ipAddress,
    });
    return { analysis, model: config.model, analyzedAt: analyzedAt.toISOString() };
  }
}

/** The command (or clause) on a line of the canonical DSL text. */
function commandAtLine(commands: Command[], line: number): Command | null {
  const visit = (list: readonly Command[]): Command | null => {
    for (const command of list) {
      if (command.line === line) return command;
      const nested = visit([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
      if (nested) return nested;
    }
    return null;
  };
  return visit(withCanonicalLineNumbers(commands));
}

/** Values of variables whose names look secret are replaced, also inside records. */
export function redactVariables(json: string): string {
  try {
    const hide = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(hide);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, SECRET_NAME.test(key) ? '***' : hide(inner)]));
      }
      return value;
    };
    return JSON.stringify(hide(JSON.parse(json)));
  } catch {
    return '{}';
  }
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

/** "Turkish" for tr-TR, English when unknown. */
function languageName(language: string | undefined): string {
  if (!language) return 'English';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(language.split('-')[0]!) ?? 'English';
  } catch {
    return 'English';
  }
}
