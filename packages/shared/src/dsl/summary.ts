import type { Command, CommandClause } from '../types/commands.js';
import { COMMAND_DEFINITIONS, isCommandName } from './command-definitions.js';
import { humanizeIdentifier } from './labels.js';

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
      return `${humanizeIdentifier(p.type)}: ${p.window ?? '?'}${p.timeout && p.timeout !== '0' ? ` (wait ${p.timeout}s)` : ''}`;
    default:
      return `${humanizeIdentifier(p.type)}: ${p.path ?? '?'}`;
  }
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
    case 'loop':
      switch (p.type) {
        case 'range':
          return `${p.variable ?? 'i'} from ${p.from ?? '?'} to ${p.to ?? '?'}${p.step && p.step !== '1' ? ` step ${p.step}` : ''}`;
        case 'list':
          return truncate(`${p.variable ?? 'item'} in ${p.list ?? '?'}`);
        case 'datatable':
          return truncate(`${p.variable ?? 'row'} in rows of ${p.table ?? '?'}`);
        case 'condition':
          return truncate(`while ${p.condition ?? '?'}`);
        case 'excelrows':
          return truncate(`${p.variable ?? 'row'} in rows of ${p.session ?? '?'}`);
        case 'eachfile':
          return truncate(`${p.variable ?? 'file'} in ${p.folder ?? '?'}${p.filter ? ` (${p.filter})` : ''}`);
        case 'eachfolder':
          return truncate(`${p.variable ?? 'folder'} in ${p.folder ?? '?'}`);
        default:
          return '';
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
