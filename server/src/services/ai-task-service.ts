import { parseDsl, validateCommands, type GenerateTaskResponse } from '@task1/shared';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { buildSystemPrompt, buildUserPrompt, extractCode } from './ai-prompt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  timeoutSeconds: number;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Problems listed back to the model when asking it to fix its code. */
const MAX_PROBLEMS_SENT = 20;

/** Parse and validation errors of generated DSL, as readable lines. */
export function problemsOf(code: string): string[] {
  const parsed = parseDsl(code);
  const diagnostics = parsed.diagnostics.length > 0 ? parsed.diagnostics : validateCommands(parsed.commands);
  return diagnostics.filter((diagnostic) => diagnostic.severity === 'error').map((diagnostic) => `Line ${diagnostic.line}: ${diagnostic.message}`);
}

/**
 * Generates task DSL from a description with an OpenAI-compatible chat completions API
 * (NVIDIA build, OpenAI, a local server, ...), configured under Administration → Settings → AI.
 * When the answer does not parse or validate, the model is asked once to fix it.
 */
export class AiTaskService {
  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async generate(
    request: { prompt: string; currentCode: string; mode: 'append' | 'replace' },
    actor: AuthUser,
    ipAddress: string,
  ): Promise<GenerateTaskResponse> {
    const config = await this.settings.getMany(['ai.baseUrl', 'ai.apiKey', 'ai.model', 'ai.maxTokens', 'ai.timeoutSeconds']);
    if (!config['ai.apiKey'] || !config['ai.baseUrl'] || !config['ai.model']) {
      throw AppError.conflict('The AI Task Generator is not set up: an administrator enters the API key under Administration → Settings → AI');
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: buildUserPrompt(request.prompt, request.currentCode, request.mode) },
    ];
    const call = (history: ChatMessage[]) =>
      this.complete(
        { baseUrl: config['ai.baseUrl'], apiKey: config['ai.apiKey'], model: config['ai.model'], maxTokens: config['ai.maxTokens'], timeoutSeconds: config['ai.timeoutSeconds'] },
        history,
      );

    const cutOff = `The answer was cut off at the maximum answer length (${config['ai.maxTokens']} tokens), so the code is incomplete. Raise "Maximum answer length" under Administration → Settings → AI, or ask for a smaller part of the task.`;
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
      details: { model: config['ai.model'], mode: request.mode, promptLength: request.prompt.length, problems: problems.length },
      ipAddress,
    });
    return { code, problems, model: config['ai.model'] };
  }

  /** The answer text; `truncated` when the model hit max_tokens before finishing. */
  private async complete(config: AiConfig, messages: ChatMessage[]): Promise<{ content: string; truncated: boolean }> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const host = new URL(url).host;
    const timeout = AbortSignal.timeout(config.timeoutSeconds * 1000);
    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, messages, temperature: 0.2, top_p: 1, max_tokens: config.maxTokens, stream: false }),
        signal: timeout,
      });
      text = await response.text();
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || timeout.aborted)) {
        throw new AppError(
          504,
          'AI_TIMEOUT',
          `The AI service at ${host} did not answer within ${config.timeoutSeconds} s. Free endpoints can queue requests for minutes: ` +
            'try a faster model or a longer timeout under Administration → Settings → AI.',
        );
      }
      throw new AppError(502, 'AI_UNAVAILABLE', `The AI service at ${host} could not be reached`);
    }

    if (!response.ok) {
      throw new AppError(502, 'AI_ERROR', `The AI service answered ${response.status}: ${providerMessage(text)}`);
    }
    let choice: { finish_reason?: unknown; message?: { content?: unknown } } | undefined;
    try {
      choice = (JSON.parse(text) as { choices?: (typeof choice)[] }).choices?.[0];
    } catch {
      choice = undefined;
    }
    const content = choice?.message?.content;
    const truncated = choice?.finish_reason === 'length';
    if (typeof content !== 'string' || !content.trim()) {
      throw new AppError(
        502,
        'AI_ERROR',
        truncated
          ? `The model used the whole answer length (${config.maxTokens} tokens) for thinking before writing any code. Raise "Maximum answer length" under Administration → Settings → AI.`
          : 'The AI service returned no answer',
      );
    }
    return { content, truncated };
  }
}

/** The provider's error message (OpenAI style `{ error: { message } }` or `{ detail }`), shortened. */
function providerMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; detail?: string; message?: string };
    const message = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? parsed.detail ?? parsed.message);
    if (message) return message.slice(0, 300);
  } catch {
    // Not JSON.
  }
  return body.slice(0, 300) || 'no details';
}
