import { inventedElements, parseDsl, validateCommands, type GenerateTaskResponse, type RefineRecordingResponse } from '@task1/shared';
import type { AuthUser } from '../utils/jwt.js';
import { buildRefineSystemPrompt, buildRefineUserPrompt, buildSystemPrompt, buildUserPrompt, extractChanges, extractCode } from './ai-prompt.js';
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


  /**
   * Turns the commands of a recording into a clean task (steps, variables, loops, waits) without
   * touching how elements are found: a result that invents or changes an element locator is
   * sent back once to be fixed, and otherwise returned with the problems listed, so the
   * recording can be inserted as it was.
   */
  async refineRecording(
    request: { code: string; goal?: string | undefined; existingVariables: string[] },
    actor: AuthUser,
    ipAddress: string,
  ): Promise<RefineRecordingResponse> {
    const config = await this.ai.config('Refining recordings with AI');
    const original = parseDsl(request.code).commands;
    const check = (code: string) => {
      const problems = problemsOf(code);
      return problems.length > 0 ? problems : inventedElements(original, parseDsl(code).commands);
    };
    const messages: ChatMessage[] = [
      { role: 'system', content: buildRefineSystemPrompt() },
      { role: 'user', content: buildRefineUserPrompt(request.code, request.goal, request.existingVariables) },
    ];

    const first = await this.ai.complete(config, messages);
    let code = extractCode(first.content);
    let changes = extractChanges(first.content);
    let problems = first.truncated
      ? [`The answer was cut off at the maximum answer length (${config.maxTokens} tokens). Raise "Maximum answer length" under Administration → Settings → AI, or record a shorter part.`]
      : check(code);
    if (!first.truncated && problems.length > 0) {
      const second = await this.ai.complete(config, [
        ...messages,
        { role: 'assistant', content: first.content },
        {
          role: 'user',
          content: `The code has these problems:\n${problems.slice(0, MAX_PROBLEMS_SENT).join('\n')}\nCopy every --dompath, --properties, --by and --target exactly from the recording. Return the complete corrected code in one \`\`\`task1 block, then the list of changes.`,
        },
      ]);
      const fixed = extractCode(second.content);
      const fixedProblems = check(fixed);
      if (!second.truncated && fixedProblems.length <= problems.length) {
        code = fixed;
        problems = fixedProblems;
        changes = extractChanges(second.content);
      }
    }

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.aiRefineRecording,
      entityType: 'Task',
      details: { model: config.model, commands: original.length, problems: problems.length },
      ipAddress,
    });
    return { code, problems, changes, model: config.model };
  }
}