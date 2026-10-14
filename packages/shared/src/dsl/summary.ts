import type { Command, CommandClause } from '../types/commands.js';
import { COMMAND_DEFINITIONS, isCommandName } from './command-definitions.js';
import { humanizeIdentifier } from './labels.js';
import { elementObjectType, parseElementProperties, type ElementKind } from './element-properties.js';
import { parseExtractColumns } from './web-extract.js';

const MAX_LENGTH = 80;

function truncate(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > MAX_LENGTH ? `${singleLine.slice(0, MAX_LENGTH - 1)}…` : singleLine;
}

/** Params worth showing first for a command, in priority order. */
const PRIMARY_PARAMS = ['text', 'message', 'prompt', 'fields', 'categories', 'condition', 'name', 'url', 'dompath', 'target', 'window', 'path', 'source', 'file', 'files', 'program', 'query', 'to', 'folder', 'xpath', 'range', 'queue', 'item'];

const STRING_OPERATORS: Readonly<Record<string, string>> = {
  equals: '=',
  notequals: '≠',
  contains: 'contains',
  notcontains: 'does not contain',
  startswith: 'starts with',
  endswith: 'ends with',
  matches: 'matches',
};

/** " (wait 5s)" for a condition that waits up to --timeout seconds. */
function waitSuffix(p: Readonly<Record<string, string>>): string {
  return p.timeout && p.timeout !== '0' ? ` (wait ${p.timeout}s)` : '';
}

/** Properties that name a captured element best, in order: what the user reads on the screen first. */
const NAMING_PROPERTIES: Readonly<Record<ElementKind, readonly string[]>> = {
  web: ['text', 'aria-label', 'title', 'placeholder', 'alt', 'value', 'name', 'id'],
  desktop: ['name', 'automationid', 'helptext'],
};

/**
 * A captured element in a few words, e.g. "Save button" or "Email text box": a short property of its
 * object properties table and its object type; the selector or target when there is no table.
 */
function elementName(kind: ElementKind, p: Readonly<Record<string, string>>): string {
  const properties = parseElementProperties(kind, p.properties);
  const named = NAMING_PROPERTIES[kind]
    .map((name) => properties.find((property) => property.name === name)?.value.trim())
    .find((value): value is string => !!value && value.length <= 40);
  const locator = kind === 'web' ? p.dompath : p.target;
  if (!named) return locator ?? '?';
  const type = elementObjectType(kind, properties);
  return type && type !== 'Element' ? `${named} ${type.toLowerCase()}` : named;
}

/** A picture marked in the editor (an id) or a picture file (its name). */
function pictureName(image: string | undefined): string {
  if (!image?.trim()) return '?';
  if (/^[0-9a-f-]{36}$/i.test(image.trim())) return 'the marked picture';
  return image.split(/[\\/]/).pop() ?? image;
}

/** `if`/`elseif` conditions in plain words, e.g. "File exists: C:\a.txt", "$count >= 10". */
function summarizeCondition(p: Readonly<Record<string, string>>): string {
  switch (p.type) {
    case undefined:
    case 'expression':
      return p.condition ?? '';
    case 'string':
      if (p.operator === 'isempty') return `${p.left ?? '?'} is empty`;
      if (p.operator === 'isnotempty') return `${p.left ?? '?'} is not empty`;
      return `${p.left ?? '?'} ${STRING_OPERATORS[p.operator ?? ''] ?? p.operator ?? '?'} "${p.right ?? ''}"${p.ignorecase === 'true' ? ' (ignore case)' : ''}`;
    case 'number':
      return `${p.left ?? '?'} ${p.operator ?? '?'} ${p.right ?? '?'}`;
    case 'boolean':
      return `${p.value ?? '?'} is ${p.is ?? 'true'}`;
    case 'windowexists':
    case 'windownotexists':
      return `${humanizeIdentifier(p.type)}: ${p.window ?? '?'}${waitSuffix(p)}`;
    case 'elementexists':
    case 'elementnotexists':
      return `${humanizeIdentifier(p.type)}: ${elementName('web', p)}${waitSuffix(p)}`;
    case 'desktopelementexists':
    case 'desktopelementnotexists':
      return `${humanizeIdentifier(p.type)}: ${elementName('desktop', p)}${p.window ? ` in ${p.window}` : ''}${waitSuffix(p)}`;
    case 'imageexists':
    case 'imagenotexists':
      return `${humanizeIdentifier(p.type)}: ${pictureName(p.image)}${p.window ? ` in ${p.window}` : ''}${waitSuffix(p)}`;
    default:
      return `${humanizeIdentifier(p.type)}: ${p.path ?? '?'}`;
  }
}

/** The mail filters of `loop --type:mail` in words, e.g. "unread, from contains bills@". */
function mailFilterWords(p: Readonly<Record<string, string>>): string {
  return [
    p.unread !== 'false' && 'unread',
    p.from && `from contains ${p.from}`,
    p.to && `to contains ${p.to}`,
    p.subject && `subject contains ${p.subject}`,
    p.body && `text contains ${p.body}`,
    p.since && `since ${p.since}`,
    p.before && `before ${p.before}`,
    p.hasattachments === 'true' && 'with attachments',
    p.hasattachments === 'false' && 'without attachments',
    p.max && `at most ${p.max}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** One-line, human-friendly description of a block for the blocks editor. */
export function summarizeCommand(node: Command | CommandClause): string {
  const p = node.params;
  switch (node.type) {
    case 'comment':
      return truncate(p.text ?? '');
    case 'set':
      return truncate(`${p.name ?? '?'}${p.type ? ` (${p.type})` : ''}${p.value !== undefined ? ` = ${p.value}` : ''}`);
    case 'log':
      return truncate(`${p.message ?? ''}${p.level && p.level !== 'info' ? ` · ${p.level}` : ''}`);
    case 'if':
    case 'elseif':
      return truncate(summarizeCondition(p));
    case 'delay':
      if (p.milliseconds) return `${p.milliseconds} ms`;
      return p.seconds ? `${p.seconds} s` : '';
    case 'input':
    case 'output':
      return truncate(`${p.name ?? '?'}: ${p.type ?? '?'}${p.default !== undefined ? ` = ${p.default}` : ''}`);
    case 'catch':
      return truncate(
        [p.errormessage && `message → $${p.errormessage}$`, p.errorline && `line → $${p.errorline}$`].filter(Boolean).join(', '),
      );
    case 'logtofile':
      return truncate(`${p.text ?? ''}${p.file ? ` → ${p.file}` : ''}`);
    case 'sendkeys':
      return truncate([p.keys, p.window && `→ ${p.window}`].filter(Boolean).join(' '));
    case 'runtask':
    case 'resumetask':
      return truncate(p.name ?? '');
    case 'stoptask':
    case 'pausetask':
      return truncate(p.name ? `${p.name}` : (p.message ?? ''));
    case 'javascript': {
      // The first line that says something (comments usually describe the script best).
      const first = (p.code ?? '').split('\n').map((line) => line.trim()).find((line) => line.length > 0) ?? '';
      return truncate(p.output ? `${first} → ${p.output}` : first);
    }
    case 'step':
      return truncate(p.description ?? '');
    case 'switch':
      return truncate(`${p.value ?? '?'}${p.ignorecase === 'true' ? ' (ignore case)' : ''}`);
    case 'case':
      return truncate(p.value === undefined ? '?' : `"${p.value}"`);
    case 'retry':
      return truncate(
        [`up to ${p.times ?? '3'} times`, p.interval && `every ${p.interval} s`, p.until && `until ${p.until}`].filter(Boolean).join(', '),
      );
    case 'onerror':
      return truncate(
        `When the task fails · error in $${p.error?.trim() || 'error'}$${p.then === 'complete' ? ' · then end as completed' : ''}`,
      );
    case 'loop': {
      // "· #i": the round's position goes into $i$.
      const index = p.index ? ` · #${p.index}` : '';
      switch (p.type) {
        case 'range':
          return `${p.variable ?? 'i'} from ${p.from ?? '?'} to ${p.to ?? '?'}${p.step && p.step !== '1' ? ` step ${p.step}` : ''}`;
        case 'times':
          return truncate(`${p.times ?? '?'} times${index}`);
        case 'list':
          return truncate(`${p.variable ?? 'item'} in ${p.list ?? '?'}${index}`);
        case 'datatable':
          return truncate(`${p.variable ?? 'row'} in rows of ${p.table ?? '?'}${index}`);
        case 'condition':
          return truncate(p.check === 'after' ? `repeat, then while ${p.condition ?? '?'}` : `while ${p.condition ?? '?'}`);
        case 'excelrows':
          return truncate(`${p.variable ?? 'row'} in rows of ${p.session ?? '?'}${index}`);
        case 'eachfile':
          return truncate(`${p.variable ?? 'file'} in ${p.folder ?? '?'}${p.filter ? ` (${p.filter})` : ''}${index}`);
        case 'eachfolder':
          return truncate(`${p.variable ?? 'folder'} in ${p.folder ?? '?'}${index}`);
        case 'mail': {
          const filters = mailFilterWords(p);
          return truncate(`each e-mail in ${p.folder || 'INBOX'}${filters ? ` (${filters})` : ''}${index}`);
        }
        default:
          return '';
      }
    }
  }

  // Extract data: the columns read, not the item selector.
  if (node.type === 'capture' && p.action === 'extract') {
    const names = parseExtractColumns(p.columns).columns.map((column) => column.name).filter(Boolean).join(', ');
    return truncate(`Extract ${names || 'data'}${p.next ? ' from several pages' : ''}${p.output ? ` → ${p.output}` : ''}`);
  }

  // Data table operations read as a sentence: "Group sales by Department: Total=sum(Amount) → summary".
  if (node.type === 'datatable') {
    const output = p.output ? ` → ${p.output}` : '';
    const table = p.name ?? '?';
    switch (p.action) {
      case 'join':
        return truncate(`Join ${table} with ${p.with ?? '?'} on ${p.on ?? '?'}${p.type && p.type !== 'inner' ? ` (${p.type})` : ''}${output}`);
      case 'groupby':
        return truncate(`Group ${table} by ${p.columns ?? '?'}${p.aggregates ? `: ${p.aggregates}` : ''}${output}`);
      case 'distinct':
        return truncate(`Remove duplicates from ${table}${p.columns ? ` by ${p.columns}` : ''}${output}`);
      case 'lookup':
        return truncate(`Look up ${p.value ?? '?'} in ${table}.${p.column ?? '?'}${p.return ? `, give ${p.return}` : ''}${output}`);
      case 'aggregate':
        return truncate(`${p.function ?? '?'} of ${p.column ?? 'rows'} in ${table}${output}`);
      case 'addcolumn':
        return truncate(`Add column ${p.column ?? '?'} to ${table}${p.value ? ` = ${p.value}` : ''}`);
    }
  }

  if (!isCommandName(node.type)) return '';
  const discriminator = COMMAND_DEFINITIONS[node.type].discriminator?.param;
  const parts: string[] = [];
  if (discriminator && p[discriminator]) parts.push(humanizeIdentifier(p[discriminator]!));
  const primary = PRIMARY_PARAMS.find((name) => name !== discriminator && p[name]);
  if (primary) parts.push(p[primary]!);
  // Session commands (excel, xml) lead with the session name: "Invoices: Read cell · 2".
  const text = (p.session ? `${p.session}: ` : '') + parts.join(' · ');
  return truncate(p.output ? `${text} → ${p.output}` : text);
}
