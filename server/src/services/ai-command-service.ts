import type { AiCommandAnswer, AiCommandRequest, AiFieldType } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AiClient, ChatContent, ChatMessage } from './ai-client.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';

const BASE = 'You are a component of an automation robot (Botream RPA). Your answer is used by the robot directly, not read by a person first.';

/**
 * Answers the `ai` command of running tasks: the agent sends the action and the input, the server
 * calls the model set up in Settings → AI (the key stays here) and returns the answer as DSL data.
 * extract and classify ask for JSON and get one repair round when the answer is not valid. Every
 * call is audited (what was sent, not the content).
 */
export class AiCommandService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly ai: AiClient,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async handle(agentId: number, request: AiCommandRequest): Promise<{ model: string; answer: AiCommandAnswer }> {
    const execution = await this.prisma.execution.findFirst({
      where: { id: BigInt(request.executionId), agentId, status: 'Running' },
      select: { id: true, triggeredById: true },
    });
    if (!execution) throw AppError.forbidden('The execution is not running on this agent');
    if (!(await this.settings.getMany(['ai.taskCommands']))['ai.taskCommands']) {
      throw AppError.forbidden('The ai command is turned off under Administration → Settings → AI');
    }
    const config = await this.ai.config('The ai command');

    const messages = buildMessages(request);
    let answer: AiCommandAnswer;
    if (request.action === 'ask') {
      answer = (await this.ai.complete(config, messages)).content.trim();
    } else {
      const first = (await this.ai.complete(config, messages)).content;
      let parsed = parseJsonObject(first);
      if (!parsed) {
        // One repair round: models sometimes add prose around the JSON.
        const retry = await this.ai.complete(config, [
          ...messages,
          { role: 'assistant', content: first },
          { role: 'user', content: 'That was not a valid JSON object. Answer again with only the JSON object, no other text.' },
        ]);
        parsed = parseJsonObject(retry.content);
      }
      if (!parsed) throw new AppError(502, 'AI_ERROR', 'The model did not answer with the JSON object it was asked for');
      answer = request.action === 'extract' ? normalizeExtract(request.fields ?? [], parsed) : normalizeClassify(request.categories ?? [], parsed);
    }

    await this.audit.record({
      userId: execution.triggeredById,
      action: AUDIT_ACTIONS.aiTaskCommand,
      entityType: 'Execution',
      entityId: request.executionId,
      // What went to the model, never the content.
      details: { action: request.action, model: config.model, inputChars: request.text?.length ?? 0, pictures: request.images?.length ?? 0, ...(request.source ? { source: request.source } : {}) },
      ipAddress: null,
    });
    return { model: config.model, answer };
  }
}

/** The chat for one request: instructions per action, then the input (text and pictures). */
export function buildMessages(request: AiCommandRequest): ChatMessage[] {
  const extra = request.instructions?.trim() ? `\nAdditional instructions from the automation author: ${request.instructions.trim()}` : '';
  let system: string;
  let task: string;
  switch (request.action) {
    case 'ask':
      system = `${BASE}\nAnswer the request in plain text, as short as the request allows, without Markdown formatting and without commentary about yourself.${extra}`;
      task = request.prompt!.trim();
      break;
    case 'extract': {
      const fields = request.fields!.map((field) => `- ${field.name} (${fieldHint(field)})`).join('\n');
      system =
        `${BASE}\nExtract the requested fields from the input. Answer with exactly one JSON object and nothing else, with exactly these keys:\n${fields}\n` +
        'Use null for a field the input does not contain; never guess. Copy values as they appear unless a type says otherwise.' +
        extra;
      task = 'Extract the fields from this input.';
      break;
    }
    case 'classify':
      system =
        `${BASE}\nDecide which one of these categories the input belongs to: ${request.categories!.map((category) => JSON.stringify(category)).join(', ')}.\n` +
        'Answer with exactly one JSON object and nothing else: {"label": <one of the categories, spelled exactly as given>, "confidence": <0 to 1>, "reason": <one short sentence>}.' +
        extra;
      task = 'Classify this input.';
      break;
  }
  const source = request.source ? ` (from ${request.source})` : '';
  const text = request.text?.trim() ? `${task}\n\nInput${source}:\n"""\n${request.text}\n"""` : task;
  const content: ChatContent = request.images?.length
    ? [{ type: 'text', text: request.text?.trim() ? text : `${text}\n\nThe input is the attached picture${request.images.length > 1 ? `s (pages in order)` : ``}${source}.` }, ...request.images.map((image) => ({ type: 'image_url' as const, image_url: { url: `data:${image.contentType};base64,${image.data}` } }))]
    : text;
  return [
    { role: 'system', content: system },
    { role: 'user', content },
  ];
}

type ExtractFieldSpec = NonNullable<AiCommandRequest['fields']>[number];

const TYPE_HINTS: Record<AiFieldType, string> = {
  text: 'text',
  number: 'a JSON number with a decimal point and no thousands separators or currency, e.g. 1234.5',
  date: 'a date as "YYYY-MM-DD"',
  boolean: 'true or false',
  list: 'a JSON array',
  table: 'a JSON array of row objects',
};

/** What the model is told about a field; a table lists its columns (e.g. the line items of an invoice). */
function fieldHint(field: ExtractFieldSpec): string {
  if (field.type !== 'table') return TYPE_HINTS[field.type];
  const columns = (field.columns ?? []).map((column) => `"${column.name}" (${TYPE_HINTS[column.type]})`).join(', ');
  return `a JSON array with one object per row of the table, each with exactly the keys ${columns}; every row of the table in order, across all pages; [] when there is none`;
}

/** The first JSON object in the answer (code fences and prose around it are ignored), or null. */
export function parseJsonObject(answer: string): Record<string, unknown> | null {
  const unfenced = answer.replace(/```(?:json)?/gi, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(unfenced.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Exactly the requested fields, typed; keys are matched case-insensitively, missing ones are null. */
export function normalizeExtract(fields: NonNullable<AiCommandRequest['fields']>, answer: Record<string, unknown>): Record<string, unknown> {
  const lookup = new Map(Object.entries(answer).map(([key, value]) => [key.toLowerCase(), value]));
  return Object.fromEntries(fields.map((field) => [field.name, field.type === 'table' ? convertTable(field, lookup.get(field.name.toLowerCase())) : convert(field.type, lookup.get(field.name.toLowerCase()))]));
}

/** Rows with exactly the table's columns, typed; anything that is not a list of rows is an empty table. */
function convertTable(field: ExtractFieldSpec, value: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(value) ? value : [];
  return rows
    .filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object' && !Array.isArray(row))
    .map((row) => normalizeExtract(field.columns ?? [], row));
}

function convert(type: AiFieldType, value: unknown): unknown {
  if (value === null || value === undefined || value === '') return null;
  switch (type) {
    case 'number':
      return typeof value === 'number' ? value : parseNumber(String(value));
    case 'boolean':
      if (typeof value === 'boolean') return value;
      return /^(true|yes|evet|1)$/i.test(String(value).trim()) ? true : /^(false|no|hay[ıi]r|0)$/i.test(String(value).trim()) ? false : null;
    case 'date':
      return parseDate(String(value));
    case 'list':
      return Array.isArray(value) ? value : [value];
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

/** 1.234,56 / 1,234.56 / "€ 12,50" → a number; null when it is not one. */
export function parseNumber(text: string): number | null {
  let value = text.replace(/[^\d.,-]/g, '');
  const comma = value.lastIndexOf(',');
  const dot = value.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    // The later separator is the decimal one.
    value = comma > dot ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, '');
  } else if (comma >= 0) {
    value = /^-?\d{1,3}(,\d{3})+$/.test(value) ? value.replace(/,/g, '') : value.replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(value)) {
    value = value.replace(/\./g, '');
  }
  const number = Number(value);
  return value !== '' && Number.isFinite(number) ? number : null;
}

/** "YYYY-MM-DD" when the text is a date (ISO, or day.month.year as written in Europe), else the text itself. */
export function parseDate(text: string): string {
  const trimmed = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const european = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(trimmed);
  if (european) return `${european[3]}-${european[2]!.padStart(2, '0')}-${european[1]!.padStart(2, '0')}`;
  return trimmed;
}

/** `{ Label, Confidence, Reason }` with Label exactly one of the categories. */
export function normalizeClassify(categories: readonly string[], answer: Record<string, unknown>): Record<string, unknown> {
  const raw = String(answer.label ?? answer.Label ?? answer.category ?? '').trim();
  const label =
    categories.find((category) => category.toLowerCase() === raw.toLowerCase()) ??
    categories.find((category) => raw.toLowerCase().includes(category.toLowerCase()));
  if (!label) throw new AppError(502, 'AI_ERROR', `The model answered "${raw.slice(0, 100)}", which is not one of the categories`);
  const confidence = Number(answer.confidence ?? answer.Confidence);
  return {
    Label: label,
    Confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null,
    Reason: typeof (answer.reason ?? answer.Reason) === 'string' ? String(answer.reason ?? answer.Reason) : '',
  };
}
