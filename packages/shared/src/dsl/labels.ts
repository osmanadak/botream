/**
 * Turns compact DSL identifiers into readable labels:
 * `getcurrenturl` → "Get current URL", `readcell` → "Read cell", `eachfile` → "Each file".
 * DSL values stay lowercase; only what users see changes.
 */

/** Words that appear in action/type/enum names, longest first for greedy splitting. */
const WORDS = [
  'transaction', 'checkbox', 'vanish', 'status', 'combo', 'attach', 'bar', 'activate', 'ascending', 'attachment', 'attribute', 'automationid', 'children', 'classname', 'collapse', 'containskey',
  'connect', 'continue', 'credential', 'dayofweek', 'dayofyear', 'decrement', 'dictionary', 'disconnect', 'duplicate',
  'increment', 'millisecond', 'navigate', 'overwrite', 'procedure', 'property', 'datatable', 'datetime', 'boolean',
  'refresh', 'regexmatch', 'replace', 'reverse', 'screenshot', 'postgresql', 'sqlserver', 'formdata', 'urlencoded',
  'restore', 'maximize', 'minimize', 'multiply', 'subtract', 'substring', 'uncheck', 'warning', 'yesnocancel',
  'okcancel', 'pageload', 'condition', 'excelrows', 'column', 'columns', 'current', 'delete', 'divide', 'double',
  'execute', 'expand', 'extract', 'formula', 'cookies', 'cookie', 'dialog', 'switch', 'encode', 'decode', 'tabs', 'tab', 'new', 'merge', 'pages', 'page', 'attachments', 'position', 'middle', 'mark', 'exit', 'folder', 'folders', 'forward', 'insert', 'modulo', 'number', 'oracle', 'record', 'remove',
  'rename', 'resize', 'second', 'seconds', 'select', 'sheets', 'sqlite', 'string', 'submit', 'toggle', 'bearer', 'anchor', 'fallback', 'below', 'above', 'near', 'queue', 'complete', 'fail', 'reference', 'priority', 'reason', 'result', 'table',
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

const ACRONYMS: Record<string, string> = { url: 'URL', js: 'JS', html: 'HTML', json: 'JSON', xml: 'XML', pdf: 'PDF', csv: 'CSV', id: 'ID', xpath: 'XPath', sqlserver: 'SQL Server', postgresql: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite', apikey: 'API key', automationid: 'Automation ID', classname: 'Class name', formdata: 'Form data', urlencoded: 'URL-encoded', pageload: 'Page load', datatable: 'Data table', datetime: 'Date time', dayofweek: 'Day of week', dayofyear: 'Day of year', yesnocancel: 'Yes / No / Cancel', okcancel: 'OK / Cancel', excelrows: 'Excel rows', regexmatch: 'Regex match', containskey: 'Contains key',
  fileexists: 'File exists', filenotexists: 'File does not exist', folderexists: 'Folder exists',
  foldernotexists: 'Folder does not exist', windowexists: 'Window exists', windownotexists: 'Window does not exist',
  screenchange: 'Screen change', element: 'Web element appears', elementgone: 'Web element disappears',
  desktopelement: 'Desktop element appears', desktopelementgone: 'Desktop element disappears',
  elementexists: 'Web element exists', elementnotexists: 'Web element does not exist',
  desktopelementexists: 'Desktop element exists', desktopelementnotexists: 'Desktop element does not exist',
  imageexists: 'Picture exists', imagenotexists: 'Picture does not exist', imagegone: 'Picture disappears',
  todatatable: 'To data table', stringify: 'To JSON text', isnumber: 'Is number', tonumber: 'To number', toboolean: 'To boolean',
  todatetime: 'To date time', titlecase: 'Title case', lastindexof: 'Last index of', indexof: 'Index of', sqrt: 'Square root',
  notequals: 'Does not equal', notcontains: 'Does not contain', isempty: 'Is empty', isnotempty: 'Is not empty',
  ondialog: 'Answer dialogs', base64encode: 'Base64 encode', base64decode: 'Base64 decode', tobase64: 'To Base64 text', frombase64: 'From Base64 text', saveto: 'Save to',
  ignorecase: 'Ignore case', matches: 'Matches (regex)', equals: 'Equals', contains: 'Contains',
  anchorposition: 'Anchor position', inprogress: 'In progress', ocr: 'OCR', readlines: 'Read lines', languages: 'Languages',
  logon: 'Sign in', logoff: 'Sign off', endothers: 'End the others', statusbar: 'Status bar', unitcount: 'Unit count', humanseconds: 'Human seconds', businessunit: 'Business unit', measure: 'Measure performance', failontimeout: 'Fail on timeout',
  ssl: 'SSL/TLS', starttls: 'STARTTLS', oauth2: 'OAuth 2.0',
  groupby: 'Group by', lookup: 'Lookup', distinct: 'Remove duplicates', aggregate: 'Sum, count, average…', avg: 'Average',
  runmacro: 'Run macro', refreshall: 'Refresh all data', exportpdf: 'Export as PDF', autofit: 'Auto-fit columns' };

/**
 * Splits into known words (longest match first, with backtracking).
 * Returns null when the value cannot be made entirely of known words.
 */
function splitWords(value: string): string[] | null {
  if (value === '') return [];
  for (const word of WORDS) {
    if (!value.startsWith(word)) continue;
    const rest = splitWords(value.slice(word.length));
    if (rest) return [word, ...rest];
  }
  return null;
}

export function humanizeIdentifier(value: string): string {
  const lower = value.toLowerCase();
  const whole = ACRONYMS[lower];
  if (whole) return whole;
  if (!/^[a-z]+$/i.test(value)) return value; // operators like ">=" or mixed text stay as written
  // Unknown compounds are only capitalized — never cut into fragments like "M at ch es".
  const text = (splitWords(lower) ?? [lower]).map((word) => ACRONYMS[word] ?? word).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
