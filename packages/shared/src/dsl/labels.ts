/**
 * Turns compact DSL identifiers into readable labels:
 * `getcurrenturl` → "Get current URL", `readcell` → "Read cell", `eachfile` → "Each file".
 * DSL values stay lowercase; only what users see changes.
 */

/** Words that appear in action/type/enum names, longest first for greedy splitting. */
const WORDS = [
  'activate', 'ascending', 'attachment', 'attribute', 'automationid', 'children', 'classname', 'collapse', 'containskey',
  'connect', 'continue', 'credential', 'dayofweek', 'dayofyear', 'decrement', 'dictionary', 'disconnect', 'duplicate',
  'increment', 'millisecond', 'navigate', 'overwrite', 'procedure', 'property', 'datatable', 'datetime', 'boolean',
  'refresh', 'regexmatch', 'replace', 'reverse', 'screenshot', 'postgresql', 'sqlserver', 'formdata', 'urlencoded',
  'restore', 'maximize', 'minimize', 'multiply', 'subtract', 'substring', 'uncheck', 'warning', 'yesnocancel',
  'okcancel', 'pageload', 'condition', 'excelrows', 'column', 'columns', 'current', 'delete', 'divide', 'double',
  'execute', 'expand', 'folder', 'folders', 'forward', 'insert', 'modulo', 'number', 'oracle', 'record', 'remove',
  'rename', 'resize', 'second', 'seconds', 'select', 'sheets', 'sqlite', 'string', 'submit', 'toggle', 'bearer',
  'apikey', 'append', 'browser', 'window', 'create', 'concat', 'contains', 'format', 'length', 'lower', 'upper',
  'minute', 'minutes', 'months', 'month', 'years', 'year', 'hours', 'hour', 'days', 'day', 'split', 'value', 'values',
  'range', 'regex', 'right', 'round', 'scroll', 'sheet', 'store', 'close', 'count', 'debug', 'empty', 'error', 'exists',
  'false', 'files', 'filter', 'focus', 'hover', 'index', 'input', 'keys', 'mysql', 'parse', 'query', 'print', 'random',
  'start', 'starts', 'ends', 'title', 'trim', 'type', 'wait', 'with', 'write', 'xpath', 'click', 'check', 'clear', 'basic',
  'child', 'cell', 'call', 'case', 'date', 'diff', 'each', 'file', 'html', 'info', 'json', 'left', 'list', 'load', 'move',
  'name', 'open', 'part', 'text', 'true', 'read', 'rows', 'row', 'save', 'send', 'sort', 'text', 'back', 'copy', 'code',
  'data', 'item', 'last', 'next', 'from', 'yes', 'xml', 'url', 'set', 'get', 'add', 'and', 'abs', 'not', 'now', 'max',
  'min', 'key', 'pad', 'put', 'for', 'col', 'all', 'end', 'ok', 'no', 'or', 'to', 'at', 'as', 'of', 'js', 'by', 'id',
].sort((a, b) => b.length - a.length);

const ACRONYMS: Record<string, string> = { url: 'URL', js: 'JS', html: 'HTML', json: 'JSON', xml: 'XML', id: 'ID', xpath: 'XPath', sqlserver: 'SQL Server', postgresql: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite', apikey: 'API key', automationid: 'Automation ID', classname: 'Class name', formdata: 'Form data', urlencoded: 'URL-encoded', pageload: 'Page load', datatable: 'Data table', datetime: 'Date time', dayofweek: 'Day of week', dayofyear: 'Day of year', yesnocancel: 'Yes / No / Cancel', okcancel: 'OK / Cancel', excelrows: 'Excel rows', regexmatch: 'Regex match', containskey: 'Contains key',
  fileexists: 'File exists', filenotexists: 'File does not exist', folderexists: 'Folder exists',
  foldernotexists: 'Folder does not exist', windowexists: 'Window exists', windownotexists: 'Window does not exist',
  notequals: 'Does not equal', notcontains: 'Does not contain', isempty: 'Is empty', isnotempty: 'Is not empty',
  ignorecase: 'Ignore case' };

/** Greedy longest-match split into known words; unknown chunks are kept as-is. */
function splitWords(value: string): string[] {
  const words: string[] = [];
  let rest = value.toLowerCase();
  while (rest.length > 0) {
    const word = WORDS.find((candidate) => rest.startsWith(candidate));
    if (word) {
      words.push(word);
      rest = rest.slice(word.length);
    } else {
      // Attach unknown characters to the previous chunk (e.g. numbers, operators).
      const next = rest.search(new RegExp(`(${WORDS.join('|')})`));
      const chunk = next <= 0 ? rest : rest.slice(0, next);
      words.push(chunk);
      rest = rest.slice(chunk.length);
    }
  }
  return words;
}

export function humanizeIdentifier(value: string): string {
  if (!/^[a-z]+$/i.test(value)) return value; // operators like ">=" or mixed text stay as written
  const whole = ACRONYMS[value.toLowerCase()];
  if (whole) return whole;
  const text = splitWords(value)
    .map((word) => ACRONYMS[word] ?? word)
    .join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
