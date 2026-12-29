import {
  buildTechnicalSummary,
  flowOutlineText,
  folderPathOf,
  type Command,
  type DocumentationLanguage,
  type DocumentationSource,
  type ImproveDocumentationResponse,
  type TaskDocumentationDto,
  type UpdateTaskDocumentationRequest,
  type improveDocumentationRequestSchema,
} from '@botream/shared';
import type { z } from 'zod';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { AiClient } from './ai-client.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import { renderDocumentationPdf } from './documentation/pdf-report.js';
import type { SettingsService } from './settings-service.js';
import { localCopyCommands, parseStoredCommands, visibleWhere } from './task-service.js';

type ImproveInput = z.output<typeof improveDocumentationRequestSchema>;

/** Runs looked at for the statistics. */
const RUN_SAMPLE = 100;
/** Characters of the generated summary the AI model reads. */
const AI_SUMMARY_LIMIT = 24_000;
/** Lines of the flow outline the AI model reads. */
const AI_FLOW_LINES = 400;

const IMPROVE_SYSTEM_PROMPT = `You write technical documentation for automations built with Botream, an RPA platform.
You get the generated technical summary of one task (its inputs, outputs, flow, dependencies and error handling) and the documentation people wrote so far.
Rewrite the written parts into a clean, well-structured document for the next developer and for a manager who reviews the task:
- The technical description, in Markdown, with these level-2 headings in this order: {headings}. Under process steps, explain the flow in plain language as a numbered list (what happens, not command syntax). Keep every fact the people wrote; do not invent systems, people, numbers or rules that are in neither the summary nor the texts; when something is not known, leave it out.
- The developer notes, in Markdown: the people's notes tidied (grouped, clear bullet points), keeping every fact, warning and to-do. When there are none, write a few practical notes from the summary (where the task is fragile, what to check before changing it).
Never include passwords, keys or connection strings. Do not add sign-off, approval or signature sections.
Answer with exactly these two parts and nothing else:
===TECHNICAL DESCRIPTION===
(the Markdown)
===DEVELOPER NOTES===
(the Markdown)`;

const HEADINGS: Record<DocumentationLanguage, string> = {
  en: '"Purpose", "Inputs", "Process steps", "Outputs", "Error handling", "Dependencies"',
  tr: '"Amaç", "Girdiler", "İşlem adımları", "Çıktılar", "Hata yönetimi", "Bağımlılıklar"',
};

const LANGUAGE_NAMES: Record<DocumentationLanguage, string> = { en: 'English', tr: 'Turkish' };

/**
 * Task documentation: the written parts (technical description and developer notes, kept on
 * the task) and the technical summary, generated on every request from the published version
 * or the user's local copy, so it always follows the task. The PDF report and Improve with AI
 * use the same structure.
 */
export class TaskDocumentationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly ai: AiClient,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async get(id: number, source: DocumentationSource, actor: AuthUser): Promise<TaskDocumentationDto> {
    const task = await this.prisma.task.findFirst({
      where: { AND: [{ id }, visibleWhere(actor.id)] },
      include: {
        currentVersion: true,
        documentationUpdatedBy: { select: { username: true } },
        localCopies: { where: { userId: actor.id }, include: { version: true } },
        schedules: { include: { agent: { select: { name: true } }, agentGroup: { select: { name: true } } }, orderBy: { name: 'asc' } },
        triggers: { include: { agent: { select: { name: true } }, agentGroup: { select: { name: true } } }, orderBy: { name: 'asc' } },
      },
    });
    if (!task) throw AppError.notFound('Task not found');
    const copy = task.localCopies[0];

    let commands: Command[];
    let versionNumber: number | null;
    if (source === 'local') {
      if (!copy) throw AppError.notFound('This task is not in your local workspace. Pull or clone it first.');
      commands = localCopyCommands(copy);
      versionNumber = copy.version?.versionNumber ?? null;
    } else {
      if (!task.currentVersion) throw AppError.notFound('This task has not been published yet: choose your local copy');
      commands = parseStoredCommands(task.currentVersion);
      versionNumber = task.currentVersion.versionNumber;
    }

    const [folders, versions, runs, ai] = await Promise.all([
      this.prisma.taskFolder.findMany({ select: { id: true, name: true, parentFolderId: true } }),
      this.prisma.taskVersion.findMany({ where: { taskId: id }, include: { createdBy: { select: { username: true } } }, orderBy: { versionNumber: 'desc' } }),
      this.prisma.execution.findMany({
        where: { taskId: id, isLocal: false },
        orderBy: { createdAt: 'desc' },
        take: RUN_SAMPLE,
        select: { status: true, startedAt: true, createdAt: true },
      }),
      this.settings.getMany(['ai.apiKey', 'ai.baseUrl', 'ai.model']),
    ]);
    const completed = runs.filter((run) => run.status === 'Completed').length;
    const failed = runs.filter((run) => run.status === 'Failed').length;
    const finished = runs.filter((run) => ['Completed', 'Failed', 'Cancelled'].includes(run.status)).length;
    const last = runs[0];
    const target = (entry: { agent: { name: string } | null; agentGroup: { name: string } | null }) => entry.agent?.name ?? entry.agentGroup?.name ?? null;

    return {
      taskId: task.id,
      name: task.name,
      folderPath: folderPathOf(folders, task.folderId),
      description: task.description,
      source,
      versionNumber,
      currentVersionNumber: task.currentVersion?.versionNumber ?? null,
      localModified: source === 'local' && copy?.kind === 'pull' && copy.modified,
      hasLocalCopy: copy !== undefined,
      generatedAt: new Date().toISOString(),
      technicalDescription: task.technicalDescription ?? '',
      developerNotes: task.developerNotes ?? '',
      documentationVersion: task.documentationVersion,
      documentationUpdatedBy: task.documentationUpdatedBy?.username ?? null,
      documentationUpdatedAt: task.documentationUpdatedAt?.toISOString() ?? null,
      canEdit: actor.permissions.has('tasks.edit'),
      aiAvailable: Boolean(ai['ai.apiKey'] && ai['ai.baseUrl'] && ai['ai.model']),
      summary: buildTechnicalSummary(commands),
      schedules: task.schedules.map((schedule) => ({
        name: schedule.name,
        cronExpression: schedule.cronExpression,
        isActive: schedule.isActive,
        nextRunAt: schedule.isActive ? (schedule.nextRunAt?.toISOString() ?? null) : null,
        target: target(schedule),
      })),
      triggers: task.triggers.map((trigger) => ({ name: trigger.name, type: trigger.type, isActive: trigger.isActive, target: target(trigger) })),
      versions: versions.map((version) => ({
        versionNumber: version.versionNumber,
        createdBy: version.createdBy.username,
        createdAt: version.createdAt.toISOString(),
        notes: version.notes,
      })),
      runs: {
        total: runs.length,
        completed,
        failed,
        successRate: finished === 0 ? null : Math.round((completed / finished) * 1000) / 10,
        lastRunAt: last ? (last.startedAt ?? last.createdAt).toISOString() : null,
        lastStatus: last?.status ?? null,
      },
    };
  }

  /** Saves the written parts, remembering the task version they describe. */
  async update(id: number, input: UpdateTaskDocumentationRequest, actor: AuthUser, ipAddress: string): Promise<TaskDocumentationDto> {
    const task = await this.prisma.task.findFirst({ where: { AND: [{ id }, visibleWhere(actor.id)] }, include: { currentVersion: { select: { versionNumber: true } } } });
    if (!task) throw AppError.notFound('Task not found');
    const changed = [
      ...((task.technicalDescription ?? '') !== input.technicalDescription ? ['technicalDescription'] : []),
      ...((task.developerNotes ?? '') !== input.developerNotes ? ['developerNotes'] : []),
    ];
    await this.prisma.task.update({
      where: { id },
      data: {
        technicalDescription: input.technicalDescription || null,
        developerNotes: input.developerNotes || null,
        documentationUpdatedById: actor.id,
        documentationUpdatedAt: new Date(),
        documentationVersion: task.currentVersion?.versionNumber ?? null,
      },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskDocumentationUpdate,
      entityType: 'Task',
      entityId: id,
      // What changed and its size, not the text.
      details: {
        name: task.name,
        changedFields: changed,
        versionNumber: task.currentVersion?.versionNumber ?? null,
        technicalDescriptionLength: input.technicalDescription.length,
        developerNotesLength: input.developerNotes.length,
      },
      ipAddress,
    });
    return this.get(id, task.currentVersion ? 'published' : 'local', actor);
  }

  /**
   * Asks the AI model for a cleaner technical description and tidier developer notes, from the
   * generated summary and the texts as they are in the editors. Nothing is saved: the person
   * applies the result to the editors, edits it and saves.
   */
  async improve(id: number, input: ImproveInput, actor: AuthUser, ipAddress: string): Promise<ImproveDocumentationResponse> {
    const config = await this.ai.config('Improve with AI');
    const doc = await this.get(id, input.source, actor);
    const language = input.language;
    const user = [
      `Task: ${doc.name}${doc.folderPath ? ` (folder ${doc.folderPath})` : ''}`,
      doc.description ? `Short description: ${doc.description}` : null,
      `Generated technical summary:\n${summaryText(doc)}`,
      `Technical description written so far:\n${input.technicalDescription.trim() || '(none)'}`,
      `Developer notes written so far:\n${input.developerNotes.trim() || '(none)'}`,
      `Write both parts in ${LANGUAGE_NAMES[language]}. Commands, parameter names and names of tasks, variables, vaults and files stay as they are.`,
    ]
      .filter((part): part is string => part !== null)
      .join('\n\n');

    const answer = await this.ai.complete(config, [
      { role: 'system', content: IMPROVE_SYSTEM_PROMPT.replace('{headings}', HEADINGS[language]) },
      { role: 'user', content: user },
    ]);
    const parts = splitAnswer(answer.content);
    if (!parts) throw new AppError(502, 'AI_ERROR', 'The AI model did not answer in the expected form. Try again.');
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.aiImproveDocumentation,
      entityType: 'Task',
      entityId: id,
      details: { model: config.model, language, source: input.source },
      ipAddress,
    });
    return {
      technicalDescription: parts.technicalDescription,
      // An empty notes part keeps what people wrote.
      developerNotes: parts.developerNotes || input.developerNotes,
      model: config.model,
    };
  }

  async pdf(id: number, source: DocumentationSource, language: DocumentationLanguage, actor: AuthUser): Promise<{ bytes: Buffer; fileName: string }> {
    const doc = await this.get(id, source, actor);
    const bytes = await renderDocumentationPdf(doc, { language });
    const safeName = doc.name.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'task';
    const version = source === 'local' ? 'local' : `v${doc.versionNumber ?? 0}`;
    return { bytes, fileName: `${safeName} - ${version}.pdf` };
  }
}

/** The generated summary as plain text for the AI model (names only, secrets already left out). */
export function summaryText(doc: TaskDocumentationDto): string {
  const s = doc.summary;
  const list = (title: string, items: readonly string[]) => (items.length > 0 ? `${title}:\n${items.map((item) => `- ${item}`).join('\n')}` : null);
  const outline = flowOutlineText(s.flow.slice(0, AI_FLOW_LINES));
  const parts = [
    list('Main steps', s.purpose.steps),
    list('Notes at the start of the task', s.purpose.comments),
    list('Inputs', s.inputs.map((input) => `${input.name} (${input.type})${input.defaultValue !== null ? `, default ${input.defaultValue}` : ''}${input.required ? ', required' : ''}`)),
    list('Outputs', s.outputs.map((output) => `${output.name} (${output.type})`)),
    list('Variables', s.variables.map((variable) => `${variable.name}${variable.type ? ` (${variable.type})` : ''}, from ${variable.source}`)),
    outline.length > 0 ? `Flow (indented by nesting):\n${outline.join('\n')}${s.flow.length > AI_FLOW_LINES || s.flowTruncated ? '\n…' : ''}` : 'Flow: empty task',
    list('Applications and windows', s.applications.map((app) => [app.kind, app.variable && `variable ${app.variable}`, app.title && `title ${app.title}`, app.path && `path ${app.path}`].filter(Boolean).join(', '))),
    list('Web addresses', s.urls.map((url) => `${url.url} (${url.command})`)),
    list('Files and folders', s.paths.map((path) => `${path.path} (${path.kind}, ${path.usedBy.join(', ')})`)),
    list('Databases', s.databases.map((db) => [db.session, db.provider, db.server && `server ${db.server}`, db.database && `database ${db.database}`, db.fromVariable && `connection from ${db.fromVariable}`].filter(Boolean).join(', '))),
    list('E-mail accounts', s.mailAccounts.map((account) => [account.server, account.vault && `vault ${account.vault}`, account.credential && `credential ${account.credential}`, account.actions.join('/')].filter(Boolean).join(', '))),
    list('Vault credentials', s.credentials.map((entry) => `${entry.vault ?? '?'} / ${entry.credential ?? '?'}`)),
    list('Called tasks', s.calledTasks.map((call) => `${call.name} (${call.command})`)),
    list('Queues', s.queues.map((queue) => `${queue.name} (${queue.actions.join(', ')})`)),
    list('Human tasks', s.humanTasks.map((task) => `${task.title}${task.fields ? ` (fields ${task.fields})` : ''}`)),
    list('AI use', s.aiUses.map((use) => `${use.action}: ${use.summary}`)),
    list('Schedules', doc.schedules.map((schedule) => `${schedule.name}: ${schedule.cronExpression}${schedule.isActive ? '' : ' (inactive)'}`)),
    list('Triggers', doc.triggers.map((trigger) => `${trigger.name} (${trigger.type})${trigger.isActive ? '' : ' (inactive)'}`)),
    list('Error handling', s.errorHandling.map((entry) => `${entry.kind}: ${entry.text}`)),
  ].filter((part): part is string => part !== null);
  const text = parts.join('\n\n');
  return text.length > AI_SUMMARY_LIMIT ? `${text.slice(0, AI_SUMMARY_LIMIT)}\n…` : text;
}

/** The two parts of the model's answer; null when the markers are missing. */
export function splitAnswer(content: string): { technicalDescription: string; developerNotes: string } | null {
  const text = content.replace(/\r\n?/g, '\n');
  const description = /={2,}\s*TECHNICAL DESCRIPTION\s*={2,}/i.exec(text);
  const notes = /={2,}\s*DEVELOPER NOTES\s*={2,}/i.exec(text);
  if (!description) return null;
  const end = notes && notes.index > description.index ? notes.index : text.length;
  const clean = (part: string) =>
    part
      .trim()
      // A model may wrap the Markdown in a code fence.
      .replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, '$1')
      .trim();
  return {
    technicalDescription: clean(text.slice(description.index + description[0].length, end)),
    developerNotes: notes && notes.index > description.index ? clean(text.slice(notes.index + notes[0].length)) : '',
  };
}
