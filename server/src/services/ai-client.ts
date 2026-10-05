import { AppError } from '../utils/errors.js';
import type { SettingsService } from './settings-service.js';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  timeoutSeconds: number;
}

/** Text, or text and pictures for models that read images (OpenAI content parts). */
export type ChatContent = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: ChatContent;
}

/**
 * An OpenAI-compatible chat completions API (NVIDIA build, OpenAI, a server on the company's own
 * network...), configured under Administration → Settings → AI. Used by the task generator and
 * the failure analysis.
 */
export class AiClient {
  constructor(
    private readonly settings: SettingsService,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  /** The configured endpoint; `feature` names what needs it in the error when it is not set up. */
  async config(feature: string): Promise<AiConfig> {
    const config = await this.settings.getMany(['ai.baseUrl', 'ai.apiKey', 'ai.model', 'ai.maxTokens', 'ai.timeoutSeconds']);
    if (!config['ai.apiKey'] || !config['ai.baseUrl'] || !config['ai.model']) {
      throw AppError.conflict(`${feature} is not set up: an administrator enters the API key under Administration → Settings → AI`);
    }
    return { baseUrl: config['ai.baseUrl'], apiKey: config['ai.apiKey'], model: config['ai.model'], maxTokens: config['ai.maxTokens'], timeoutSeconds: config['ai.timeoutSeconds'] };
  }

  /** The answer text; `truncated` when the model hit max_tokens before finishing. */
  async complete(config: AiConfig, messages: ChatMessage[]): Promise<{ content: string; truncated: boolean }> {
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
          ? `The model used the whole answer length (${config.maxTokens} tokens) for thinking before writing an answer. Raise "Maximum answer length" under Administration → Settings → AI.`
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
