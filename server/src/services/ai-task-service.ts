import { parseDsl, validateCommands, type GenerateTaskResponse } from '@task1/shared';
import type { AuthUser } from '../utils/jwt.js';
import { buildSystemPrompt, buildUserPrompt, extractCode } from './ai-prompt.js';
import type { AiClient, ChatMessage } from './ai-client.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

/** Problems listed back to the model when asking it to fix its code. */
const MAX_PROBLEMS_SENT = 20;

/** Parse and validation errors of generated DSL, as readable lines. */
export function problemsOf(code: string): string[] {
  const parsed = parseDsl(code);
  const diagnostics = parsed.diagnostics.length > 0 ? parsed.diagnostics : validateCommands(parsed.commands);
  return diagnostics.filter((diagnostic) => diagnostic.severity === 'error').map((diagnostic) => `Line ${diagnostic.line}: ${diagnostic.message}`);
}

/**
 * Generates task DSL from a description with the configured AI service (see AiClient). When the
 * answer does not parse or validate, the model is asked once to fix it.
 */
export class AiTaskService {
  constructor(
    private readonly ai: AiClient,
    private readonly audit: AuditService,
  ) {}

  async generate(
    request: { prompt: string; currentCode: string; mode: 'append' | 'replace' },
    actor: AuthUser,
    ipAddress: string,
  ): Promise<GenerateTaskResponse> {
    const config = await this.ai.config('The AI Task Generator');

    const messages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: buildUserPrompt(request.prompt, request.currentCode, request.mode) },
    ];
    const call = (history: ChatMessage[]) => this.ai.complete(config, history);

    const cutOff = `The answer was cut off at the maximum answer length (${config.maxTokens} tokens), so the code is incomplete. Raise "Maximum answer length" under Administration → Settings → AI, or ask for a smaller part of the task.`;
    const first = await call(messages);
    let code = extractCode(first.content);
    let problems = problemsOf(code);
    if (first.truncated) {
      // Asking a cut-off answer to fix itself only gets cut off again.
      problems = [cutOff, ...problems];
    } else if (problems.length > 0) {
      const repair: ChatMessage[] = [
        ...messages,
        { role: 'assistant', content: first.content },
        {
          role: 'user',
          content: `The code has these problems:\n${problems.slice(0, MAX_PROBLEMS_SENT).join('\n')}\nReturn the complete corrected code only, in one \`\`\`task1 block.`,
        },
      ];
      const second = await call(repair);
      const fixed = extractCode(second.content);
      const fixedProblems = problemsOf(fixed);
      if (!second.truncated && fixedProblems.length <= problems.length) {
        code = fixed;
        problems = fixedProblems;
      }
    }

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.aiGenerateTask,
      entityType: 'Task',
      // The request text is the user's own; the key and the answer stay out of the log.
      details: { model: config.model, mode: request.mode, promptLength: request.prompt.length, problems: problems.length },
      ipAddress,
    });
    return { code, problems, model: config.model };
  }
}
