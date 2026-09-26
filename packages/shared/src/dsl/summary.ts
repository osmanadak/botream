import type { Command, CommandClause } from '../types/commands.js';
import { COMMAND_DEFINITIONS, isCommandName } from './command-definitions.js';
import { humanizeIdentifier } from './labels.js';

const MAX_LENGTH = 80;

function truncate(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > MAX_LENGTH ? `${singleLine.slice(0, MAX_LENGTH - 1)}…` : singleLine;
}

/** Params worth showing first for a command, in priority order. */
const PRIMARY_PARAMS = ['text', 'message', 'condition', 'name', 'url', 'dompath', 'target', 'window', 'path', 'source', 'file', 'program', 'query', 'to', 'folder'];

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
      return truncate(p.condition ?? '');
    case 'delay':
      if (p.milliseconds) return `${p.milliseconds} ms`;
      return p.seconds ? `${p.seconds} s` : '';
    case 'input':
    case 'output':
      return truncate(`${p.name ?? '?'}: ${p.type ?? '?'}${p.default !== undefined ? ` = ${p.default}` : ''}`);
    case 'logtofile':
      return truncate(`${p.text ?? ''}${p.file ? ` → ${p.file}` : ''}`);
    case 'sendkeys':
      return truncate([p.keys, p.window && `→ ${p.window}`].filter(Boolean).join(' '));
    case 'runtask':
      return truncate(p.name ?? '');
    case 'loop':
      switch (p.type) {
        case 'range':
          return `${p.variable ?? 'i'} from ${p.from ?? '?'} to ${p.to ?? '?'}${p.step && p.step !== '1' ? ` step ${p.step}` : ''}`;
        case 'list':
          return truncate(`${p.variable ?? 'item'} in ${p.list ?? '?'}`);
        case 'condition':
          return truncate(`while ${p.condition ?? '?'}`);
        case 'excelrows':
          return truncate(`${p.variable ?? 'row'} in rows of ${p.source ?? '?'}`);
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
  const text = parts.join(' · ');
  return truncate(p.output ? `${text} → ${p.output}` : text);
}
