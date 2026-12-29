import { CLAUSE_NAMES, COMMAND_DEFINITIONS, COMMAND_NAMES, humanizeIdentifier, type ClauseName, type CommandName, type CommandParams } from '@botream/shared';
import { t } from '@/i18n';
import { commandLabel } from './commandVisuals';
import { CLAUSE_OWNERS } from './editorActions';

/** Something Ctrl+K can add: a command, a command with its action chosen, or a section of a block. */
export interface QuickAddEntry {
  key: string;
  label: string;
  detail: string;
  type: CommandName;
  /** Params set on the new command (its action). */
  params?: CommandParams;
  /** A section (else, catch…) of the selected block instead of a command. */
  clause?: ClauseName;
  /** Opens a wizard for the new block (Extract data). */
  wizard?: 'webExtract';
  /** Lowercase text the search looks in. */
  haystack: string;
}

/** Words people type for a command that its name and description may not contain. */
const SYNONYMS: Partial<Record<CommandName, string>> = {
  capture: 'click type fill enter text field button link web page element select check',
  browser: 'open website url page chrome edge firefox tab navigate',
  desktop: 'click window application app program ui field button',
  sendkeys: 'keyboard type press hotkey shortcut',
  mail: 'email e-mail outlook smtp imap inbox attachment',
  restapi: 'http https api request rest json get post webhook',
  database: 'sql query db select insert update table',
  loop: 'for each repeat iterate rows list while',
  delay: 'sleep pause wait seconds',
  wait: 'until appears visible loaded',
  messagebox: 'message alert popup dialog ask',
  prompt: 'ask input user question',
  excel: 'xlsx xls spreadsheet workbook sheet cell row',
  csv: 'comma separated',
  pdf: 'document text extract',
  file: 'copy move delete rename exists read write',
  folder: 'directory create list files',
  set: 'variable assign value declare create',
  string: 'text uppercase lowercase trim replace split substring between regex length',
  number: 'math calculate add subtract multiply divide round increment counter',
  boolean: 'true false toggle not and or flag',
  list: 'array items add remove count sort join',
  dictionary: 'record key value map field',
  datetime: 'date time now today add days format parse difference',
  datatable: 'table rows columns cell filter sort',
  if: 'condition when check compare else',
  try: 'error catch handle exception finally',
  onerror: 'error handler global exception fails failure whole task on error report cleanup',
  throw: 'error fail raise',
  log: 'write print trace',
  runtask: 'call subtask another task',
  ai: 'gpt llm model extract classify read invoice',
  ocr: 'text from image screen read scan',
  image: 'picture screenshot find citrix remote',
  humantask: 'approve approval inbox person form review human manual',
  queue: 'work item next complete',
  javascript: 'js script code',
  run: 'start program exe process powershell cmd',
  sap: 'transaction gui erp',
  screenshot: 'picture capture screen image',
  clipboard: 'copy paste',
  zip: 'compress archive unzip extract',
};

/** Words people type for one action of a command (key `command:action`). */
const ACTION_SYNONYMS: Readonly<Record<string, string>> = {
  'loop:mail': 'email e-mail emails mails each mail every message messages inbox outlook imap unread attachments',
};

/** Lowercase without Turkish dots and accents, so "işlem" finds "islem" and the other way round. */
export function fold(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i');
}

let cache: QuickAddEntry[] | null = null;

/** Every command, every action of every command and every section, once. */
export function quickAddEntries(): QuickAddEntry[] {
  if (cache) return cache;
  const entries: QuickAddEntry[] = [];
  for (const type of COMMAND_NAMES) {
    const definition = COMMAND_DEFINITIONS[type];
    // Commands replaced by others (variable → string, number…) are not offered for new blocks.
    if (definition.supersededBy) continue;
    const label = commandLabel(type);
    const common = `${type} ${label} ${definition.category} ${SYNONYMS[type] ?? ''}`;
    entries.push({ key: type, label, detail: definition.description, type, haystack: fold(`${common} ${definition.description}`) });
    const discriminator = definition.discriminator;
    for (const [action, variant] of Object.entries(discriminator?.variants ?? {})) {
      const actionLabel = humanizeIdentifier(action);
      entries.push({
        key: `${type}:${action}`,
        label: `${label} · ${actionLabel}`,
        detail: variant.description ?? definition.description,
        type,
        params: { [discriminator!.param]: action },
        haystack: fold(`${common} ${action} ${actionLabel} ${variant.description ?? ''} ${ACTION_SYNONYMS[`${type}:${action}`] ?? ''}`),
      });
    }
  }
  // The Extract data wizard: what people call scraping a list or table off a web page.
  const extractLabel = t('Extract data from a web page');
  entries.push({
    key: 'capture:extract:wizard',
    label: extractLabel,
    detail: t('Reads repeating items (product cards, search results, list rows) into a table, page after page: click two items, then the values you want.'),
    type: 'capture',
    params: { action: 'extract' },
    wizard: 'webExtract',
    haystack: fold(`${extractLabel} extract data scrape scraping web page list table rows items cards products search results pages pagination next capture`),
  });
  for (const clause of CLAUSE_NAMES) {
    const owner = CLAUSE_OWNERS[clause];
    entries.push({
      key: `clause:${clause}`,
      label: t('{clause} (section of {block})', { clause: commandLabel(clause), block: commandLabel(owner) }),
      detail: t('Adds {clause} to the selected {block} block', { clause: commandLabel(clause).toLowerCase(), block: commandLabel(owner) }),
      type: owner,
      clause,
      haystack: fold(`${clause} ${commandLabel(clause)} ${owner} section`),
    });
  }
  cache = entries;
  return entries;
}

/**
 * The entries matching what was typed, best first: every word must appear; words at the start of
 * the name or of one of its words, and the command's own name, count most.
 */
export function searchQuickAdd(query: string, limit = 60): QuickAddEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { entry: QuickAddEntry; score: number }[] = [];
  for (const entry of quickAddEntries()) {
    const label = fold(entry.label);
    const labelWords = label.split(/[\s·()]+/).filter(Boolean);
    let score = 0;
    let matches = true;
    for (const word of words) {
      if (label.startsWith(word)) score += 6;
      else if (labelWords.some((part) => part.startsWith(word))) score += 4;
      else if (entry.haystack.includes(word)) score += 1;
      else {
        matches = false;
        break;
      }
    }
    if (!matches) continue;
    if (words.length === 1 && entry.type === words[0] && !entry.params && !entry.clause) score += 3;
    // A bare command when its actions also match: the actions are more useful.
    if (!entry.params && !entry.clause && COMMAND_DEFINITIONS[entry.type].discriminator) score -= 1;
    scored.push({ entry, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.label.length - b.entry.label.length)
    .slice(0, limit)
    .map((item) => item.entry);
}
