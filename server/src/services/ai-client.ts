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

/** Tokens a request used, as the provider reported them (OpenAI `usage`); cached: prompt tokens billed at the cached rate. */
export interface AiUsage {
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
}

/** Adds up the usage of several requests (a generation and its repair round). */
export function addUsage(...usages: (AiUsage | undefined)[]): AiUsage {
  const total: AiUsage = { promptTokens: 0, cachedTokens: 0, completionTokens: 0 };
  for (const usage of usages) {
    if (!usage) continue;
    total.promptTokens += usage.promptTokens;
    total.cachedTokens += usage.cachedTokens;
    total.completionTokens += usage.completionTokens;
  }
  return total;
}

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

  /**
   * How each endpoint and model wants its request (learned from its 400 answers): newer OpenAI
   * models take `max_completion_tokens` instead of `max_tokens`, and some only their default
   * temperature. Kept for the server's lifetime.
   */
  private readonly dialects = new Map<string, Dialect>();

  /** The answer text; `truncated` when the model hit the answer length before finishing; `usage` when the provider reports it. */
  async complete(config: AiConfig, messages: ChatMessage[]): Promise<{ content: string; truncated: boolean; usage?: AiUsage }> {
    const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const host = new URL(url).host;
    const timeout = AbortSignal.timeout(config.timeoutSeconds * 1000);
    const key = `${url}\n${config.model}`;
    const dialect: Dialect = { ...(this.dialects.get(key) ?? { tokenParam: 'max_tokens', sampling: true }) };
    let response: Response;
    let text: string;
    // A rejected parameter is changed and the request sent again (each change at most once).
    for (let attempt = 0; ; attempt++) {
      try {
        response = await this.fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify(requestBody(config, messages, dialect)),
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
      if (response.ok || response.status !== 400 || attempt >= 2 || !adapt(dialect, providerMessage(text))) break;
    }
    if (!response.ok) {
      throw new AppError(502, 'AI_ERROR', `The AI service answered ${response.status}: ${providerMessage(text)}`);
    }
    this.dialects.set(key, dialect);
    let choice: { finish_reason?: unknown; message?: { content?: unknown } } | undefined;
    let usage: AiUsage | undefined;
    try {
      const parsed = JSON.parse(text) as { choices?: (typeof choice)[]; usage?: unknown };
      choice = parsed.choices?.[0];
      usage = readUsage(parsed.usage);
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
    return { content, truncated, ...(usage ? { usage } : {}) };
  }
}

/** OpenAI's `usage` (`prompt_tokens_details.cached_tokens` for the cached part); undefined when the provider sends none. */
function readUsage(value: unknown): AiUsage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const usage = value as { prompt_tokens?: unknown; completion_tokens?: unknown; prompt_tokens_details?: { cached_tokens?: unknown } | null };
  const count = (field: unknown) => (typeof field === 'number' && Number.isFinite(field) ? field : 0);
  if (typeof usage.prompt_tokens !== 'number') return undefined;
  return { promptTokens: count(usage.prompt_tokens), cachedTokens: count(usage.prompt_tokens_details?.cached_tokens), completionTokens: count(usage.completion_tokens) };
}

/** What a model accepts in a request. */
interface Dialect {
  /** `max_tokens` (most OpenAI-compatible servers) or `max_completion_tokens` (newer OpenAI models). */
  tokenParam: 'max_tokens' | 'max_completion_tokens';
  /** Whether `temperature`/`top_p` may be set (some reasoning models accept only their defaults). */
  sampling: boolean;
}

function requestBody(config: AiConfig, messages: ChatMessage[], dialect: Dialect): Record<string, unknown> {
  return {
    model: config.model,
    messages,
    ...(dialect.sampling ? { temperature: 0.2, top_p: 1 } : {}),
    [dialect.tokenParam]: config.maxTokens,
    stream: false,
  };
}

/**
 * Changes the dialect for a 400 answer that names a parameter the model does not take; false
 * when the answer is about something else (or the change was made already).
 */
export function adapt(dialect: Dialect, message: string): boolean {
  const text = message.toLowerCase();
  if (dialect.tokenParam === 'max_tokens' && text.includes('max_tokens') && text.includes('max_completion_tokens')) {
    dialect.tokenParam = 'max_completion_tokens';
    return true;
  }
  if (dialect.tokenParam === 'max_completion_tokens' && text.includes('max_completion_tokens') && /unsupported|not supported|unrecognized|unknown|extra/.test(text)) {
    dialect.tokenParam = 'max_tokens';
    return true;
  }
  if (dialect.sampling && /temperature|top_p/.test(text) && /unsupported|not supported|does not support|only the default/.test(text)) {
    dialect.sampling = false;
    return true;
  }
  return false;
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
