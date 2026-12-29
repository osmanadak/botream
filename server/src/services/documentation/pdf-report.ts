import { fileURLToPath } from 'node:url';
import pdfmake from 'pdfmake';
import type { Content, ContentText, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces.js';
import {
  flowOutlineText,
  parseMarkdown,
  type DocumentationLanguage,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownList,
  type TaskDocumentationDto,
} from '@botream/shared';
import { documentationLabels, formatDocumentationDate, type DocumentationLabel, type Translate } from './labels.js';

/**
 * The documentation PDF: a cover, a table of contents, the written parts (Markdown) and the
 * generated sections, with page numbers and a footer on every page after the cover. Roboto (in
 * server/src/assets/fonts, copied to dist/assets by the build and staged by the installer) is
 * embedded, so Turkish letters show everywhere.
 */

/** Fonts next to the code: src/assets in development, dist/assets in the installed server. */
const FONTS_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));
const FONT_FILES = ['Roboto-Regular.ttf', 'Roboto-Medium.ttf', 'Roboto-Italic.ttf', 'Roboto-MediumItalic.ttf'];

let configured = false;

function configure(): void {
  if (configured) return;
  pdfmake.setFonts({
    Roboto: {
      normal: `${FONTS_DIR}Roboto-Regular.ttf`,
      bold: `${FONTS_DIR}Roboto-Medium.ttf`,
      italics: `${FONTS_DIR}Roboto-Italic.ttf`,
      bolditalics: `${FONTS_DIR}Roboto-MediumItalic.ttf`,
    },
  });
  // The report never loads anything from the network, and from disk only its fonts.
  pdfmake.setUrlAccessPolicy(() => false);
  const allowed = new Set(FONT_FILES.map((name) => `${FONTS_DIR}${name}`.toLowerCase()));
  pdfmake.setLocalAccessPolicy((path) => allowed.has(path.toLowerCase()));
  configured = true;
}

/** Characters Roboto has no glyph for, written with ones it has. */
const REPLACEMENTS: Readonly<Record<string, string>> = { '→': '->', '←': '<-', '≠': '!=', '≥': '>=', '≤': '<=', '✓': 'v', '✗': 'x' };

function printable(text: string): string {
  return text.replace(/[→←≠≥≤✓✗]/g, (char) => REPLACEMENTS[char] ?? char);
}

const COLORS = { text: '#1f2937', muted: '#6b7280', accent: '#1668dc', border: '#d1d5db', headerFill: '#f3f4f6', codeFill: '#f3f4f6' };

// ─── Markdown ────────────────────────────────────────────────────────

function inlines(parts: readonly MarkdownInline[]): ContentText['text'] {
  return parts.map((part) => ({
    text: printable(part.text),
    ...(part.bold ? { bold: true } : {}),
    ...(part.italic ? { italics: true } : {}),
    ...(part.code ? { background: COLORS.codeFill, color: '#b42318' } : {}),
  }));
}

function listContent(list: MarkdownList): Content {
  const items = list.items.map((item): Content => (item.children ? { stack: [{ text: inlines(item.inlines) }, listContent(item.children)] } : { text: inlines(item.inlines) }));
  return list.ordered ? { ol: items, start: list.start, margin: [0, 0, 0, 6] } : { ul: items, margin: [0, 0, 0, 6] };
}

function markdownContent(blocks: readonly MarkdownBlock[]): Content[] {
  return blocks.map((block): Content => {
    switch (block.type) {
      case 'heading':
        return { text: inlines(block.inlines), style: `md${block.level}` };
      case 'paragraph':
        return { text: inlines(block.inlines), margin: [0, 0, 0, 6] };
      case 'list':
        return listContent(block);
      case 'code':
        return {
          table: { widths: ['*'], body: [[{ text: printable(block.text), fontSize: 8.5, preserveLeadingSpaces: true, fillColor: COLORS.codeFill, margin: [4, 4, 4, 4] }]] },
          layout: 'noBorders',
          margin: [0, 2, 0, 8],
        };
      case 'quote':
        return { text: inlines(block.inlines), italics: true, color: COLORS.muted, margin: [12, 0, 0, 6] };
      case 'rule':
        return { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: COLORS.border }], margin: [0, 4, 0, 8] };
    }
  });
}

// ─── Building blocks ─────────────────────────────────────────────────

function heading(text: string, level: 1 | 2 = 1): Content {
  return level === 1
    ? { text, style: 'h1', tocItem: true, tocMargin: [0, 2, 0, 0] }
    : { text, style: 'h2', tocItem: true, tocStyle: { color: COLORS.muted }, tocMargin: [14, 0, 0, 0] };
}

function muted(text: string): Content {
  return { text: printable(text), color: COLORS.muted, margin: [0, 0, 0, 6] };
}

function table(headers: readonly string[], rows: readonly (readonly (string | null | undefined)[])[], widths?: (string | number)[]): Content {
  const header: TableCell[] = headers.map((text) => ({ text, bold: true, fillColor: COLORS.headerFill }));
  const body: TableCell[][] = [header, ...rows.map((row) => row.map((cell): TableCell => ({ text: printable(cell ?? '–') })))];
  return {
    table: { headerRows: 1, widths: widths ?? headers.map(() => '*'), body, dontBreakRows: true },
    layout: {
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      hLineColor: () => COLORS.border,
      vLineColor: () => COLORS.border,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
    fontSize: 8.5,
    margin: [0, 0, 0, 10],
  };
}

function bullets(items: readonly string[], t: Translate): Content {
  return items.length === 0 ? muted(t('none')) : { ul: items.map((item) => printable(item)), margin: [0, 0, 0, 8] };
}

/** A sub-section with a table, or "None". */
function subsection(t: Translate, label: DocumentationLabel, rows: number, content: () => Content): Content[] {
  return [heading(t(label), 2), rows === 0 ? muted(t('none')) : content()];
}

/** Only the sub-sections that have something; "None" when none has. */
function filledSubsections(t: Translate, parts: readonly [DocumentationLabel, number, () => Content][]): Content[] {
  const filled = parts.filter(([, rows]) => rows > 0);
  return filled.length === 0 ? [muted(t('none'))] : filled.flatMap(([label, rows, content]) => subsection(t, label, rows, content));
}

/** Two columns without a header row: a name and its value. */
function keyValueTable(rows: readonly (readonly [string, string | null])[]): Content {
  const body: TableCell[][] = rows.map(([key, value]) => [{ text: key, color: COLORS.muted }, { text: printable(value ?? '–') }]);
  return {
    table: { widths: ['*', 'auto'], body },
    layout: { hLineWidth: () => 0.5, vLineWidth: () => 0, hLineColor: () => COLORS.border, paddingTop: () => 3, paddingBottom: () => 3 },
    fontSize: 9,
    margin: [0, 0, 0, 10],
  };
}

// ─── The report ──────────────────────────────────────────────────────

export interface PdfReportOptions {
  language: DocumentationLanguage;
  /** The generated date shown; the documentation's own generatedAt by default. */
  now?: Date;
}

export function buildDocumentationDefinition(doc: TaskDocumentationDto, options: PdfReportOptions): TDocumentDefinitions {
  const { language } = options;
  const t = documentationLabels(language);
  const date = (value: string | Date) => formatDocumentationDate(value, language);
  const generated = date(options.now ?? doc.generatedAt);
  const s = doc.summary;
  const yesNo = (value: boolean) => (value ? t('yes') : t('no'));
  const version = doc.versionNumber === null ? t('notPushed') : String(doc.versionNumber);

  const generatedLine =
    doc.source === 'local'
      ? doc.versionNumber === null
        ? t('generatedFromLocalNew', { date: generated })
        : t('generatedFromLocal', { version: doc.versionNumber, date: generated })
      : t('generatedFrom', { version, date: generated });
  const stale =
    doc.documentationVersion !== null && doc.currentVersionNumber !== null && doc.currentVersionNumber > doc.documentationVersion
      ? t('stale', { from: doc.documentationVersion, to: doc.currentVersionNumber })
      : null;

  const cover: Content[] = [
    { text: 'Botream', color: COLORS.accent, fontSize: 14, bold: true, margin: [0, 160, 0, 6] },
    { text: t('reportTitle'), color: COLORS.muted, fontSize: 13, margin: [0, 0, 0, 24] },
    { text: printable(doc.name), fontSize: 28, bold: true, margin: [0, 0, 0, 24] },
    table(
      [t('folder'), t('version'), t('generated')],
      [[doc.folderPath || t('noFolder'), version, generated]],
      ['*', 'auto', 'auto'],
    ),
    muted(generatedLine),
    ...(doc.source === 'local' && doc.localModified ? [muted(t('localChanges'))] : []),
    ...(doc.description ? [{ text: printable(doc.description), margin: [0, 12, 0, 0] } satisfies Content] : []),
  ];

  const written = (label: DocumentationLabel, text: string): Content[] => [
    heading(t(label)),
    ...(text.trim() ? markdownContent(parseMarkdown(text)) : [muted(t('notWritten'))]),
  ];

  const lastSaved =
    doc.documentationUpdatedAt && doc.documentationUpdatedBy
      ? [muted(t('lastSaved', { user: doc.documentationUpdatedBy, date: date(doc.documentationUpdatedAt), version: doc.documentationVersion ?? '–' }))]
      : [];

  const overview: Content[] = [
    heading(t('overview')),
    ...(doc.description ? [{ text: printable(doc.description), margin: [0, 0, 0, 6] } satisfies Content] : []),
    ...(s.purpose.steps.length > 0 ? [{ text: t('mainSteps'), bold: true, margin: [0, 4, 0, 2] } satisfies Content, { ol: s.purpose.steps.map(printable), margin: [0, 0, 0, 8] } satisfies Content] : []),
    ...(s.purpose.comments.length > 0 ? [{ text: t('leadingComments'), bold: true, margin: [0, 4, 0, 2] } satisfies Content, bullets(s.purpose.comments, t)] : []),
    ...(!doc.description && s.purpose.steps.length === 0 && s.purpose.comments.length === 0 ? [muted(t('none'))] : []),
  ];

  const inputsOutputs: Content[] = [
    heading(t('inputsOutputs')),
    ...subsection(t, 'inputs', s.inputs.length, () =>
      table([t('name'), t('type'), t('defaultValue'), t('required')], s.inputs.map((input) => [input.name, input.type, input.defaultValue, yesNo(input.required)]), ['*', 'auto', '*', 'auto']),
    ),
    ...subsection(t, 'outputs', s.outputs.length, () => table([t('name'), t('type')], s.outputs.map((output) => [output.name, output.type]))),
  ];

  const variables: Content[] = [
    heading(t('variables')),
    s.variables.length === 0
      ? muted(t('none'))
      : table([t('name'), t('type'), t('declaredBy'), t('initialValue')], s.variables.map((variable) => [variable.name, variable.type, variable.source, variable.initialValue]), ['auto', 'auto', 'auto', '*']),
  ];

  const outline = flowOutlineText(s.flow);
  const flow: Content[] = [
    heading(t('flow')),
    outline.length === 0
      ? muted(t('none'))
      : {
          stack: s.flow.map((line, index) => ({
            text: printable(outline[index]!.trimStart()),
            margin: [line.depth * 12, 0, 0, 1],
            fontSize: 8.5,
            ...(line.kind !== 'command' ? { bold: true } : {}),
            ...(line.disabled ? { color: COLORS.muted, decoration: 'lineThrough' as const } : {}),
          })),
          margin: [0, 0, 0, 8],
        },
    ...(s.flowTruncated ? [muted(t('flowTruncated', { count: s.flow.length }))] : []),
  ];

  const dependencies: Content[] = [
    heading(t('dependencies')),
    ...filledSubsections(t, [
      [
        'applications',
        s.applications.length,
        () => table([t('kind'), t('variable'), t('title'), t('path')], s.applications.map((app) => [t(`app.${app.kind}`), app.variable, app.title, app.path]), ['auto', 'auto', '*', '*']),
      ],
      ['webAddresses', s.urls.length, () => table([t('address'), t('usage')], s.urls.map((url) => [url.url, t(`url.${url.command}`)]), ['*', 'auto'])],
      [
        'paths',
        s.paths.length,
        () => table([t('path'), t('kind'), t('usedBy')], s.paths.map((path) => [path.path, path.kind === 'file' ? t('file') : t('folderKind'), path.usedBy.join(', ')]), ['*', 'auto', 'auto']),
      ],
      [
        'databases',
        s.databases.length,
        () =>
          table(
            [t('connection'), t('provider'), t('server'), t('database')],
            s.databases.map((db) => [db.session, db.provider, db.fromVariable ? t('fromVariable', { name: db.fromVariable }) : db.server, db.database]),
          ),
      ],
      [
        'mailAccounts',
        s.mailAccounts.length,
        () => table([t('server'), t('port'), t('vault'), t('credential'), t('actions')], s.mailAccounts.map((account) => [account.server, account.port, account.vault, account.credential, account.actions.join(', ')])),
      ],
      ['credentials', s.credentials.length, () => table([t('vault'), t('credential'), t('usedBy')], s.credentials.map((entry) => [entry.vault, entry.credential, entry.usedBy.join(', ')]))],
      ['calledTasks', s.calledTasks.length, () => table([t('task'), t('command')], s.calledTasks.map((call) => [call.name, call.command]), ['*', 'auto'])],
      ['queues', s.queues.length, () => table([t('name'), t('actions')], s.queues.map((queue) => [queue.name, queue.actions.join(', ')]))],
      ['humanTasks', s.humanTasks.length, () => table([t('title'), t('command'), t('fields')], s.humanTasks.map((task) => [task.title, `humantask ${task.action}`, task.fields]), ['*', 'auto', '*'])],
      ['aiUses', s.aiUses.length, () => table([t('command'), t('usage')], s.aiUses.map((use) => [`ai ${use.action}`, use.summary]), ['auto', '*'])],
    ]),
  ];

  const schedulesTriggers: Content[] = [
    heading(t('schedulesTriggers')),
    ...filledSubsections(t, [
      [
        'schedules',
        doc.schedules.length,
        () =>
          table(
            [t('name'), t('schedule'), t('active'), t('nextRun'), t('runsOn')],
            doc.schedules.map((schedule) => [schedule.name, schedule.cronExpression, yesNo(schedule.isActive), schedule.nextRunAt ? date(schedule.nextRunAt) : null, schedule.target ?? t('anyAgent')]),
          ),
      ],
      [
        'triggers',
        doc.triggers.length,
        () =>
          table(
            [t('name'), t('type'), t('active'), t('runsOn')],
            doc.triggers.map((trigger) => [trigger.name, isTriggerType(trigger.type) ? t(`trigger.${trigger.type}`) : trigger.type, yesNo(trigger.isActive), trigger.target ?? t('anyAgent')]),
          ),
      ],
    ]),
  ];

  const errorKinds = ['onerror', 'try', 'retry', 'continue', 'commandretry', 'throw'] as const;
  const errorHandling: Content[] = [
    heading(t('errorHandling')),
    ...(s.errorHandling.length === 0
      ? [muted(t('none'))]
      : errorKinds.flatMap((kind): Content[] => {
          const entries = s.errorHandling.filter((entry) => entry.kind === kind);
          return entries.length === 0 ? [] : [{ text: t(`error.${kind}`), bold: true, margin: [0, 2, 0, 2] }, bullets(entries.map((entry) => entry.text), t)];
        })),
  ];

  const history: Content[] = [
    heading(t('versionHistory')),
    doc.versions.length === 0
      ? muted(t('none'))
      : table([t('version'), t('author'), t('date'), t('note')], doc.versions.map((entry) => [String(entry.versionNumber), entry.createdBy, date(entry.createdAt), entry.notes]), ['auto', 'auto', 'auto', '*']),
  ];

  const stats = s.statistics;
  const statistics: Content[] = [
    heading(t('statistics')),
    keyValueTable([
      [t('commands'), String(stats.commands)],
      [t('blocks'), String(stats.blocks)],
      [t('disabledCommands'), String(stats.disabled)],
      [t('maxDepth'), String(stats.maxDepth)],
      [t('runs'), String(doc.runs.total)],
      [t('successRate'), doc.runs.successRate === null ? null : `${doc.runs.successRate}%`],
      [t('lastRun'), doc.runs.lastRunAt ? `${date(doc.runs.lastRunAt)}${doc.runs.lastStatus ? ` · ${doc.runs.lastStatus}` : ''}` : null],
    ]),
    ...(stats.byCategory.length > 0 ? [heading(t('byCategory'), 2), keyValueTable(stats.byCategory.map((entry) => [entry.category, String(entry.count)] as const))] : []),
  ];

  const footerText =
    doc.source === 'local' ? t('footerLocal', { task: doc.name, date: generated }) : t('footer', { task: doc.name, version, date: generated });

  return {
    info: { title: `${doc.name} - ${t('reportTitle')}`, author: 'Botream', subject: t('reportTitle'), creator: 'Botream', producer: 'Botream' },
    language: language === 'tr' ? 'tr-TR' : 'en-GB',
    pageSize: 'A4',
    pageMargins: [40, 48, 40, 56],
    defaultStyle: { font: 'Roboto', fontSize: 10, color: COLORS.text, lineHeight: 1.2 },
    styles: {
      h1: { fontSize: 15, bold: true, color: COLORS.accent, margin: [0, 14, 0, 8] },
      h2: { fontSize: 11.5, bold: true, margin: [0, 8, 0, 4] },
      md1: { fontSize: 13, bold: true, margin: [0, 8, 0, 4] },
      md2: { fontSize: 12, bold: true, margin: [0, 6, 0, 4] },
      md3: { fontSize: 11, bold: true, margin: [0, 4, 0, 3] },
      md4: { fontSize: 10, bold: true, italics: true, margin: [0, 4, 0, 2] },
    },
    footer: (page: number, pages: number): Content =>
      page === 1
        ? ''
        : {
            columns: [
              { text: printable(footerText), width: '*' },
              { text: t('page', { page, pages }), width: 'auto' },
            ],
            fontSize: 8,
            color: COLORS.muted,
            margin: [40, 18, 40, 0],
          },
    content: [
      ...cover,
      { toc: { title: { text: t('contents'), style: 'h1' } }, pageBreak: 'before' },
      { text: '', pageBreak: 'after' },
      ...(stale ? [{ text: printable(stale), color: '#b45309', margin: [0, 0, 0, 8] } satisfies Content] : []),
      ...written('technicalDescription', doc.technicalDescription),
      ...written('developerNotes', doc.developerNotes),
      ...lastSaved,
      ...overview,
      ...inputsOutputs,
      ...variables,
      ...flow,
      ...dependencies,
      ...schedulesTriggers,
      ...errorHandling,
      ...history,
      ...statistics,
    ],
  };
}

function isTriggerType(type: string): type is 'file' | 'mail' | 'webhook' | 'hotkey' | 'queue' {
  return type === 'file' || type === 'mail' || type === 'webhook' || type === 'hotkey' || type === 'queue';
}

/** The report as PDF bytes. */
export async function renderDocumentationPdf(doc: TaskDocumentationDto, options: PdfReportOptions): Promise<Buffer> {
  configure();
  return pdfmake.createPdf(buildDocumentationDefinition(doc, options)).getBuffer();
}
