import { LOG_LEVELS, VARIABLE_TYPES } from '../constants/index.js';
import type {
  ClauseDefinition,
  ClauseName,
  CommandDefinition,
  CommandName,
  CommandVariant,
  DiscriminatorDefinition,
  ParamDefinition,
  ParamSpec,
  ParamSuggestion,
  ParamKind,
} from '../types/commands.js';
import type { VariableType } from '../types/enums.js';

export const COMMAND_NAMES = [
  // General
  'comment',
  'set',
  'log',
  'logtofile',
  'messagebox',
  'prompt',
  'delay',
  'wait',
  'input',
  'output',
  // Flow control
  'step',
  'if',
  'loop',
  'try',
  'switch',
  'retry',
  'onerror',
  'break',
  'continue',
  'throw',
  'runtask',
  'stoptask',
  'pausetask',
  'resumetask',
  'queue',
  'humantask',
  // Web
  'browser',
  'capture',
  // Desktop
  'window',
  'desktop',
  'sendkeys',
  'mouse',
  'screenshot',
  'ocr',
  'image',
  'clipboard',
  // SAP
  'sap',
  // Data
  'variable',
  'string',
  'number',
  'boolean',
  'list',
  'dictionary',
  'datetime',
  'datatable',
  'excel',
  'xml',
  'json',
  'csv',
  'pdf',
  'document',
  'javascript',
  'database',
  // Communication
  'mail',
  'restapi',
  // AI
  'ai',
  // System
  'file',
  'folder',
  'zip',
  'run',
  'process',
] as const;

export const CLAUSE_NAMES = ['elseif', 'else', 'catch', 'finally', 'case', 'default'] as const;

/** Commands that are only valid inside a loop. */
export const LOOP_ONLY_COMMANDS: readonly CommandName[] = ['break', 'continue'];

/** Reserved DSL param that marks any command as disabled (Command.disabled in the JSON model). */
export const DISABLED_PARAM = 'disabled';

/** Lines that close a block. They exist only in DSL text, never in the JSON model. */
export const BLOCK_END_KEYWORDS: Readonly<Record<'step' | 'if' | 'loop' | 'try' | 'switch' | 'retry' | 'onerror', string>> = {
  step: 'endstep',
  if: 'endif',
  loop: 'endloop',
  try: 'endtry',
  switch: 'endswitch',
  retry: 'endretry',
  onerror: 'endonerror',
};

// ─── Param helpers ────────────────────────────────────────────────────

type ParamOptions = Omit<ParamDefinition, 'name' | 'kind'>;

function optional(name: string, kind: ParamKind, options: ParamOptions = {}): ParamDefinition {
  return { name, kind, ...options };
}

function required(name: string, kind: ParamKind, options: ParamOptions = {}): ParamDefinition {
  return { name, kind, ...options, required: true };
}

/**
 * How desktop elements are found (--technology): auto tries UI Automation 3, then 2; uia3 and
 * uia2 use only that one. Chosen before capturing; the agent captures and runs with it.
 */
export const DESKTOP_TECHNOLOGIES = ['auto', 'uia3', 'uia2'] as const;
export type DesktopTechnology = (typeof DESKTOP_TECHNOLOGIES)[number];

/** Agent capability (sent in its handshake) for --technology on desktop elements; older agents always use UI Automation 3. */
export const DESKTOP_TECHNOLOGY_CAPABILITY = 'desktop-technology';

/**
 * How a web element is captured and found (capture --technology): html is the page itself
 * (--dompath is a selector); uia is the browser's own windows and dialogs read with UI Automation
 * (--dompath is a desktop locator such as name=Open or an XPath in --window, and the command
 * runs as a desktop command). auto captures page elements as html and the browser's own
 * windows as uia, and runs as html.
 */
export const WEB_TECHNOLOGIES = ['auto', 'html', 'uia'] as const;
export type WebTechnology = (typeof WEB_TECHNOLOGIES)[number];

/** Agent capability for capturing the browser's own windows with auto (older agents capture page elements only). */
export const WEB_TECHNOLOGY_CAPABILITY = 'web-technology';

/** capture --technology:uia actions, as the desktop command runs them (gettext reads the text property). */
export const BROWSER_UI_ACTIONS = [
  'click',
  'doubleclick',
  'rightclick',
  'clear',
  'check',
  'uncheck',
  'hover',
  'focus',
  'scrollto',
  'waitfor',
  'settext',
  'appendtext',
  'select',
  'getproperty',
  'setproperty',
  'gettext',
  'exists',
] as const;

function oneOf(name: string, values: readonly string[], options: ParamOptions = {}): ParamDefinition {
  return { name, kind: 'enum', values, ...options };
}

/** Builds variants that share the same param list. */
function variantsWith(names: readonly string[], params: readonly ParamDefinition[], description?: string): Record<string, CommandVariant> {
  return Object.fromEntries(names.map((name) => [name, description ? { description, params } : { params }]));
}

const OUTPUT = optional('output', 'identifier', { description: 'Variable that receives the result' });
const OUTPUT_REQUIRED = required('output', 'identifier', { description: 'Variable that receives the result' });
const TIMEOUT = (seconds: number) => optional('timeout', 'number', { default: String(seconds), description: 'Timeout in seconds' });
const RETRY = [
  optional('retry', 'number', {
    description: 'Number of retry attempts. When not set, screen and file commands try once more after a passing problem (a page still loading, a covered element, a locked file); 0 turns that off',
  }),
  optional('retryinterval', 'number', { default: '1', description: 'Seconds between retries' }),
] as const;

// ─── Property lists (what the agent reads and writes) ────────────────

/** HTML attributes worth offering; any other attribute name works as well. */
const WEB_ATTRIBUTES: readonly ParamSuggestion[] = [
  { value: 'href', description: 'Link target' },
  { value: 'src', description: 'Image or frame source' },
  { value: 'id', description: 'Element id' },
  { value: 'class', description: 'CSS classes' },
  { value: 'name', description: 'Form field name' },
  { value: 'title', description: 'Tooltip text' },
  { value: 'placeholder', description: 'Hint text of an empty field' },
  { value: 'alt', description: 'Alternative text of an image' },
  { value: 'type', description: 'Input type' },
];

/** capture --action:getproperty (PlaywrightWebAutomation.GetPropertyAsync). */
const WEB_READABLE_PROPERTIES: readonly ParamSuggestion[] = [
  { value: 'text', description: 'Visible text' },
  { value: 'value', description: 'Current value of an input, select or textarea' },
  { value: 'innerhtml', description: 'HTML inside the element' },
  { value: 'outerhtml', description: 'HTML of the element itself' },
  { value: 'visible', description: 'true when the element is shown now (false when hidden or missing)' },
  { value: 'enabled', description: 'true when the element can be used' },
  { value: 'checked', description: 'true when a check box, radio button or switch is on' },
  { value: 'selectedtext', description: 'Text of the selected option of a drop-down list' },
  { value: 'selectedindex', description: 'Position of the selected option (1 = first, 0 = none)' },
  { value: 'itemcount', description: 'Number of options of a drop-down list' },
  { value: 'x', description: 'Left edge in pixels, in the visible part of the page' },
  { value: 'y', description: 'Top edge in pixels, in the visible part of the page' },
  { value: 'width', description: 'Width in pixels' },
  { value: 'height', description: 'Height in pixels' },
  { value: 'tag', description: 'HTML tag, e.g. input' },
  ...WEB_ATTRIBUTES,
];

/** capture --action:setproperty (PlaywrightWebAutomation.SetPropertyAsync). */
const WEB_WRITABLE_PROPERTIES: readonly ParamSuggestion[] = [
  { value: 'value', description: 'Fills an input, select or textarea' },
  { value: 'text', description: 'Replaces the visible text' },
  { value: 'innerhtml', description: 'Replaces the HTML inside the element' },
  ...WEB_ATTRIBUTES,
];

/** desktop --action:getproperty (FlaUiDesktopAutomation.GetElementPropertyAsync). */
const DESKTOP_PROPERTIES: readonly ParamSuggestion[] = [
  { value: 'value', description: 'Text of an edit box (or the name when it has no value)' },
  { value: 'name', description: 'Name / label of the element' },
  { value: 'automationid', description: 'Automation id' },
  { value: 'classname', description: 'Window class name' },
  { value: 'controltype', description: 'Button, Edit, CheckBox, …' },
  { value: 'isenabled', description: 'true or false' },
  { value: 'isoffscreen', description: 'true when not visible on screen' },
  { value: 'ischecked', description: 'true when a check box or toggle is on' },
  { value: 'helptext', description: 'Help text' },
  { value: 'isvisible', description: 'true when shown on screen' },
  { value: 'selectedtext', description: 'Selected item(s) of a list or combo box' },
  { value: 'frameworkid', description: 'UI technology: Win32, WinForm, WPF, DirectUI…' },
  { value: 'processid', description: 'Id of the process the element belongs to' },
  { value: 'x', description: 'Left edge in screen pixels' },
  { value: 'y', description: 'Top edge in screen pixels' },
  { value: 'width', description: 'Width in pixels' },
  { value: 'height', description: 'Height in pixels' },
];

/** window --action:getproperty (the window record, DesktopParams.ToRecord). */
const WINDOW_PROPERTIES: readonly ParamSuggestion[] = [
  { value: 'Title', description: 'Window title' },
  { value: 'Path', description: 'Program path' },
  { value: 'ProcessId', description: 'Process id' },
  { value: 'X', description: 'Left edge in pixels' },
  { value: 'Y', description: 'Top edge in pixels' },
  { value: 'Width', description: 'Width in pixels' },
  { value: 'Height', description: 'Height in pixels' },
  { value: 'IsMinimized', description: 'true or false' },
  { value: 'IsMaximized', description: 'true or false' },
  { value: 'Handle', description: 'Window handle' },
];

// ─── Command definitions ──────────────────────────────────────────────

const WEB_ELEMENT_SIMPLE_ACTIONS = [
  'click',
  'doubleclick',
  'rightclick',
  'clear',
  'check',
  'uncheck',
  'hover',
  'focus',
  'submit',
  'scrollto',
  'waitfor',
] as const;

const DESKTOP_ELEMENT_SIMPLE_ACTIONS = [
  'click',
  'doubleclick',
  'rightclick',
  'clear',
  'check',
  'uncheck',
  'hover',
  'focus',
  'expandcollapse',
  'scrollto',
  'waitfor',
] as const;

const WINDOW = required('window', 'variable', {
  description: 'Window from window --action:open/attach, or a set --type:window pattern',
  picker: 'windowVariable',
});
/** Screenshot taken when the element was captured, with the element marked (shown in the editor; agents ignore it). */
const CAPTURE_IMAGE = optional('image', 'string', { hidden: true, description: 'Id of the capture screenshot' });
const OBJECT_PROPERTIES_DESCRIPTION =
  'Object properties of the captured element. Every checked property must match; the selector is built from them';
/**
 * Finding the element again when the page or window changed: other locators to try, and a nearby
 * element that does not change (anchor) to pick the right one among several matches.
 */
const FALLBACK = optional('fallback', 'string', {
  description: 'Other selectors to try when the first finds nothing, separated by " || ". Alternatives from the properties table are tried after them by themselves',
});
const ANCHOR_POSITION = oneOf('anchorposition', ['near', 'right', 'left', 'below', 'above'], {
  default: 'near',
  description: 'Where the element is, seen from the anchor: the closest match on that side is used',
});
/** An element in a window, located by UI Automation (desktop command, wait for a desktop element). */
const DESKTOP_ELEMENT = [
  WINDOW,
  oneOf('by', ['automationid', 'name', 'classname', 'xpath', 'index'], { required: true }),
  required('target', 'string', { description: 'Identifier value', picker: 'desktopElement' }),
  optional('properties', 'string', { description: OBJECT_PROPERTIES_DESCRIPTION, picker: 'desktopProperties', primary: true }),
  CAPTURE_IMAGE,
  optional('anchor', 'string', {
    description: 'A nearby element that does not change, e.g. name=Amount, automationid=lblTotal, classname=Static or an XPath; among several matches of --target the one closest to it is used',
    picker: 'desktopAnchor',
  }),
  ANCHOR_POSITION,
  FALLBACK,
  // Chosen in the capture dialog and the properties table, so it is not a field of its own.
  oneOf('technology', DESKTOP_TECHNOLOGIES, {
    default: 'auto',
    hidden: true,
    description: 'UI technology the element is found with: auto (UI Automation 3, then 2), uia3 (UI Automation 3) or uia2 (UI Automation 2, for some older Win32 and WinForms applications)',
  }),
] as const;
const WEB_ELEMENT = required('dompath', 'string', { description: 'XPath or CSS selector', picker: 'webElement' });
/** Mouse wheel turns in the browser (one notch is 100 pixels). */
const WHEEL_AMOUNT = required('amount', 'number', { description: 'Wheel notches: positive scrolls up, negative down (one notch is about 100 pixels)' });
const WEB_FRAME = optional('frame', 'string', {
  description: 'Selector of the iframe the element is in, e.g. #payment; nested frames as outer >> inner. The page itself when empty',
});
const WEB_ELEMENT_PROPERTIES = [
  optional('properties', 'string', { description: OBJECT_PROPERTIES_DESCRIPTION, picker: 'webProperties', primary: true }),
  CAPTURE_IMAGE,
  optional('anchor', 'string', {
    description: 'Selector of a nearby element that does not change (a label, a heading); among several matches of --dompath the one closest to it is used',
    picker: 'webAnchor',
  }),
  ANCHOR_POSITION,
  FALLBACK,
] as const;
/** Which page a web command acts on: the variable from rowser --action:open --output:x. */
const BROWSER_TARGET = optional('browser', 'variable', { description: 'Browser from browser --action:open --output (default: the page used last)', variableType: 'browser' });
/** Name given at excel --action:open; later commands refer to the workbook by it. */
const EXCEL_SESSION = required('session', 'string', { session: 'excel', description: 'Session name given when the workbook was opened' });
const XML_SESSION = required('session', 'string', { session: 'xml', description: 'Session name given when the document was opened' });
const SAP_SESSION = optional('session', 'string', { session: 'sap', default: 'SAP', description: 'Session name: given at logon/attach, used by the commands after it' });
const SAP_ID = required('id', 'string', { description: 'The component id, e.g. wnd[0]/usr/ctxtVBAK-AUART (Capture: click it in SAP)', picker: 'sapElement', primary: true });
const XPATH = required('xpath', 'string', { description: 'XPath, e.g. /Orders/Order[@id="7"]/Total' });
const JSON_SOURCE = required('source', 'value', { description: 'JSON: a variable (e.g. $response.Json$) or JSON text' });
const JSON_PATH_DESCRIPTION = 'e.g. data.items[0].name, items[$i$].price or ["key with spaces"]';
const JSON_PATH = required('path', 'string', { description: JSON_PATH_DESCRIPTION });
const JSON_PATH_OPTIONAL = optional('path', 'string', { description: `${JSON_PATH_DESCRIPTION}; the whole JSON when empty` });
const PDF_FILE = required('file', 'string', { pathType: 'file', description: 'PDF file' });
const PDF_PASSWORD = optional('password', 'string', { description: 'Password that opens the document, when it is protected' });
const PDF_PAGES_DESCRIPTION = 'Page numbers and ranges, e.g. 1-3,5 or 4- (page 4 to the last)';
const PDF_DESTINATION = required('destination', 'string', { pathType: 'file', newFile: true, description: 'PDF file to write (replaced when it exists)' });
/**
 * Signing in to a mail server: with a vault credential (--vault + --credential name, or a
 * credential variable), so the password never appears in the task, or with a typed-in --username
 * and --password (plain text in the task). --authtype picks password, oauth2 (Microsoft 365 app
 * registration) or, for sending only, none.
 */
const MAIL_VAULT = optional('vault', 'string', {
  description: 'Vault that holds the mail account (Vaults page); --credential is then the name of the credential in it',
  picker: 'vault',
  primary: true,
});
const MAIL_CREDENTIAL_DESCRIPTION =
  'The mail account: the name of a credential in --vault (its user name and password, kept on the Vaults page), or a credential variable ($cred$). ' +
  'Gmail, Outlook.com and Yahoo need an app password; with --authtype:oauth2 the credential is the app registration (client id / client secret)';
/** The mail account typed in instead of a vault credential. */
const MAIL_LOGIN = [
  optional('username', 'string', {
    description: 'The user name of the mail account (usually its address), typed in instead of --credential; with --authtype:oauth2 the client id of the app registration',
  }),
  optional('password', 'string', {
    secret: true,
    description: 'The password (or app password) for --username. It is stored in the task as plain text: prefer a vault credential (--vault, --credential)',
  }),
] as const;
const MAIL_OAUTH = [
  optional('tenant', 'string', { description: 'oauth2: the Microsoft 365 directory, e.g. contoso.onmicrosoft.com or its id' }),
  optional('mailbox', 'string', { description: 'oauth2: the address whose mailbox is used (send: the --from address when empty)' }),
] as const;
const MAIL_OAUTH_DESCRIPTION =
  'oauth2: Microsoft 365 sign-in with an app registration (IMAP.AccessAsApp / SMTP.SendAsApp), for mailboxes where password sign-in is switched off';
/**
 * Connection settings shared by SMTP and IMAP. --security replaces the older --ssl (true/false),
 * which still works: ssl:false is none, ssl:true TLS on the TLS port and STARTTLS elsewhere.
 */
const MAIL_CONNECTION = [
  oneOf('security', ['auto', 'ssl', 'starttls', 'none'], {
    default: 'auto',
    description:
      'auto: TLS on ports 465/993, STARTTLS when the server offers it on other ports (a password is never sent unencrypted); ' +
      'ssl: TLS from the start; starttls: must switch to TLS; none: unencrypted (internal servers only)',
  }),
  optional('ssl', 'boolean', { description: 'Older form of --security: false = none, true = TLS or STARTTLS (--security wins when both are set)' }),
  optional('timeout', 'number', { default: '60', description: 'Seconds to wait for the mail server before giving up' }),
  optional('ignoresslerrors', 'boolean', {
    default: 'false',
    description: 'Accept any server certificate (internal servers with a self-signed certificate); keep false for public servers',
  }),
] as const;
const SMTP_SERVERS: readonly ParamSuggestion[] = [
  { value: 'smtp.gmail.com', description: 'Gmail: port 587 (app password)' },
  { value: 'smtp.office365.com', description: 'Microsoft 365: port 587' },
  { value: 'smtp-mail.outlook.com', description: 'Outlook.com / Hotmail: port 587 (app password)' },
  { value: 'smtp.mail.yahoo.com', description: 'Yahoo: port 465 (app password)' },
  { value: 'smtp.yandex.com', description: 'Yandex: port 465 (app password)' },
];
const IMAP_SERVERS: readonly ParamSuggestion[] = [
  { value: 'imap.gmail.com', description: 'Gmail: port 993 (app password)' },
  { value: 'outlook.office365.com', description: 'Microsoft 365: port 993' },
  { value: 'imap-mail.outlook.com', description: 'Outlook.com / Hotmail: port 993 (app password)' },
  { value: 'imap.mail.yahoo.com', description: 'Yahoo: port 993 (app password)' },
  { value: 'imap.yandex.com', description: 'Yandex: port 993 (app password)' },
];
/** The IMAP account the mailbox actions sign in to (mail --action:folders needs nothing more). */
const MAIL_ACCOUNT = [
  required('server', 'string', { description: 'IMAP server, e.g. imap.gmail.com or outlook.office365.com', suggestions: IMAP_SERVERS }),
  optional('port', 'number', { default: '993', description: '993 for TLS (usual), 143 for STARTTLS or unencrypted' }),
  MAIL_VAULT,
  optional('credential', 'value', { description: `${MAIL_CREDENTIAL_DESCRIPTION}. Or type in --username and --password instead`, picker: 'vaultCredential', primary: true }),
  ...MAIL_LOGIN,
  ...MAIL_CONNECTION,
  oneOf('authtype', ['password', 'oauth2'], { default: 'password', description: MAIL_OAUTH_DESCRIPTION }),
  ...MAIL_OAUTH,
] as const;
/** The IMAP mailbox the mail read/count/saveattachments/move/delete/markread actions work on. */
const MAILBOX = [
  ...MAIL_ACCOUNT,
  optional('folder', 'string', { default: 'INBOX', description: 'Mail folder, e.g. INBOX or Processed (mail --action:folders lists them)' }),
] as const;
/** Which messages mail read and count look at. */
const MAIL_FILTERS = [
  optional('unread', 'boolean', { default: 'true', description: 'Only unread messages' }),
  optional('from', 'string', { description: 'Only messages whose sender contains this' }),
  optional('to', 'string', { description: 'Only messages whose recipients contain this' }),
  optional('subject', 'string', { description: 'Only messages whose subject contains this' }),
  optional('body', 'string', { description: 'Only messages whose text contains this' }),
  optional('since', 'value', { description: 'Only messages received on or after this date' }),
  optional('before', 'value', { description: 'Only messages received before this date' }),
  optional('hasattachments', 'boolean', { description: 'true: only messages with attachments; false: only messages without' }),
] as const;
const MAIL_ID = required('id', 'value', { description: 'Id of a message from mail read, e.g. $message.Id$ (valid in the folder it was read from)' });
const PROCESS_NAME_DESCRIPTION = 'Program name (notepad or notepad.exe; * and ? allowed) or a process id';
const NAME = required('name', 'identifier', { description: 'Variable to operate on' });
/** The variable a typed data command (string, number, list…) works on; editors list variables of that type. */
const typedName = (variableType: VariableType, description: string) => required('name', 'identifier', { description, variableType });
const TEXT_NAME = typedName('string', 'The text variable');
const NUMBER_NAME = typedName('number', 'The number variable');
const BOOLEAN_NAME = typedName('boolean', 'The true/false variable');
const LIST_NAME = typedName('list', 'The list variable');
const DICTIONARY_NAME = typedName('dictionary', 'The dictionary or record variable');
const DATETIME_NAME = typedName('datetime', 'The date/time variable');
const TABLE_NAME = typedName('datatable', 'The data table variable');
/** A column of the data table in --name; editors suggest its columns when the task shows them. */
const TABLE_COLUMN = (description?: string) => required('column', 'string', { picker: 'tableColumn', columnsOf: ['name'], ...(description ? { description } : {}) });
/** Data table operations (join, distinct, groupby, lookup, aggregate; see dsl/data-tables.ts). */
const TABLE_WITH = required('with', 'variable', { description: 'The other data table, e.g. $customers$', variableType: 'datatable' });
const TABLE_ON = required('on', 'string', {
  description: 'The column both tables share, e.g. CustomerId, or Left=Right when the names differ, e.g. Id=CustomerId (several pairs comma separated)',
  picker: 'tableColumn',
  columnsOf: ['name', 'with'],
});
const TABLE_JOIN_TYPE = oneOf('type', ['inner', 'left', 'full'], {
  default: 'inner',
  description: 'inner: only rows with a match; left: every row of the table (empty values without a match); full: every row of both tables',
});
const TABLE_DISTINCT_COLUMNS = optional('columns', 'string', {
  description: 'Compare only these columns, comma separated (e.g. Email); the first row of each is kept. All columns when empty',
  picker: 'tableColumn',
  columnsOf: ['name'],
  multiple: true,
  primary: true,
});
const TABLE_GROUP_COLUMNS = required('columns', 'string', {
  description: 'The columns that form a group, comma separated, e.g. Department or Region, Year',
  picker: 'tableColumn',
  columnsOf: ['name'],
  multiple: true,
});
const TABLE_AGGREGATES = optional('aggregates', 'string', {
  description:
    'What each group row gets, comma separated: Name=function(Column) with sum, count, avg, min, max, first or last; count() counts the rows. E.g. Total=sum(Amount), Orders=count()',
  picker: 'aggregates',
  columnsOf: ['name'],
  primary: true,
});
const TABLE_COLUMN_VALUE = optional('value', 'value', {
  description:
    "The value of every row: a formula calculated for each row, where $row.Column$ is that row's value (e.g. =$row.Price$ * $row.Qty$), or a fixed value. Empty when not set",
  primary: true,
});
const TABLE_LOOKUP = [
  TABLE_COLUMN('The column to search'),
  required('value', 'value', { description: 'The value to find (numbers match numbers, text ignores case)' }),
  optional('return', 'string', {
    description: 'The column whose value you want; the whole row as a record ($found.Column$) when empty',
    picker: 'tableColumn',
    columnsOf: ['name'],
    primary: true,
  }),
  optional('default', 'value', { description: 'The result when no row matches (empty when not set)' }),
] as const;
const TABLE_AGGREGATE = [
  oneOf('function', ['sum', 'count', 'avg', 'min', 'max'], { required: true, description: 'sum, count (non-empty values; rows without --column), average, smallest or largest' }),
  optional('column', 'string', { description: 'The column to calculate (not needed for count, which then counts the rows)', picker: 'tableColumn', columnsOf: ['name'] }),
] as const;
const FILE_PATH = required('path', 'string', { description: 'File path', pathType: 'file' });
/** A file the command writes (created when missing). */
const FILE_PATH_TO_WRITE = required('path', 'string', { description: 'File path (created when missing)', pathType: 'file', newFile: true });
const FOLDER_PATH = required('path', 'string', { description: 'Folder path', pathType: 'folder' });
const SUBFOLDER = optional('subfolder', 'boolean', { default: 'false', description: 'Include subfolders' });
const DB_SESSION = required('session', 'string', { session: 'database', description: 'Session name given when connecting' });
/** A work queue created under Queues in the web UI. */
const QUEUE_NAME = required('queue', 'string', { description: 'Name of the work queue (Queues page)', picker: 'queue' });

/** humantask --action:ask/create: the form and who it is for. */
const HUMAN_TASK_FORM = [
  required('title', 'string', { description: 'What the person is asked, e.g. "Check invoice $invoice.InvoiceNo$"', primary: true }),
  required('fields', 'string', {
    description: 'The form: Name[:type], comma separated; types text (default), multiline, number, date, boolean, choice(A|B|C). E.g. "InvoiceNo, Total:number, Date:date, Status:choice(Open|Closed)"',
    picker: 'humanTaskForm',
    primary: true,
  }),
  optional('values', 'value', { description: 'Values to start with: a record ($invoice$) or {"Total": 120}' }),
  optional('required', 'string', { description: 'Fields that must be filled in, comma separated', managedBy: 'fields' }),
  optional('readonly', 'string', { description: 'Fields shown but not changeable, comma separated', managedBy: 'fields' }),
  optional('outcomes', 'string', {
    default: 'Done',
    description: 'The buttons, comma separated, e.g. "Approve, Reject"; the one pressed is $result.Outcome$',
    picker: 'outcomes',
    primary: true,
  }),
  optional('assignee', 'string', {
    description: 'Who may complete it: user names and role names, comma separated; anyone with the Inbox when empty',
    picker: 'assignee',
  }),
  optional('description', 'string', { description: 'Instructions shown above the form' }),
  optional('file', 'string', { pathType: 'file', description: 'A file on the agent machine shown next to the form: PDF, picture or text (up to 10 MB)' }),
];
const HUMAN_TASK_WAIT = optional('timeout', 'number', { default: '0', description: 'Minutes to wait; then the command fails (the task of ask expires). 0 waits without limit' });
const HUMAN_TASK_ID = required('id', 'number', { description: 'The task id from humantask --action:create', primary: true });
const WORK_ITEM = required('item', 'variable', {
  description: 'The work item taken with queue --action:next or the loop variable of loop --type:queue',
  variableType: 'record',
});
const DB_PARAMS = optional('params', 'string', { description: 'Comma-separated name=value pairs, e.g. id=$id$,status=active' });

/**
 * Condition kinds shared by `if` and `elseif`. Omitting --type keeps the classic
 * expression form (`if --condition:$a$>5`), so existing tasks stay valid.
 */
const EXPRESSION = required('condition', 'expression', { description: 'e.g. $count$ > 5 and $status$ = "ok"' });
/** loop: the round's position (0, 1, 2…), for the loop types whose --variable is an item rather than a counter. */
const LOOP_INDEX = optional('index', 'identifier', {
  description: "Variable that receives the round's position, starting at 0 (the first item is 0, as in $list[0]$)",
  primary: true,
});
const WILDCARD_PATH = (pathType: 'file' | 'folder') =>
  required('path', 'string', {
    pathType,
    description:
      pathType === 'file'
        ? 'File path; wildcards allowed, e.g. C:\\Reports\\*.xlsx (any matching file in the folder)'
        : 'Folder path; wildcards allowed, e.g. C:\\Projects\\2026* (any matching subfolder)',
  });
/** The picture that image commands, image conditions (if --type:imageexists) and image waits look for. */
const SCREEN_IMAGE = [
  required('image', 'string', {
    description: 'The picture to look for: mark it on the screen (Capture picture), or a .png/.jpg/.bmp file on the agent machine',
    picker: 'screenImage',
    primary: true,
  }),
  optional('window', 'variable', { description: 'Look only in this window (brought to the front first); the whole screen when empty', picker: 'windowVariable' }),
  optional('similarity', 'number', {
    default: '90',
    description: 'How similar a spot must be, in percent (50–100). Lower finds pictures that changed a little (colours, smoothing); higher avoids look-alikes',
  }),
] as const;
/** --timeout of the screen conditions: 0 checks once, now. */
const CONDITION_WAIT = (what: string) => optional('timeout', 'number', { default: '0', description: `Seconds to wait for the ${what} before deciding (0: check once, now)` });
const CONDITION_DISCRIMINATOR: DiscriminatorDefinition = {
  param: 'type',
  required: false,
  omittedLabel: 'Expression',
  whenOmitted: { params: [EXPRESSION] },
  variants: {
    expression: { description: 'A free-form condition expression.', params: [EXPRESSION] },
    string: {
      description: 'Compares text.',
      params: [
        required('left', 'value', { description: 'Text or $variable$ to test', variableType: 'string' }),
        oneOf('operator', ['equals', 'notequals', 'contains', 'notcontains', 'startswith', 'endswith', 'matches', 'isempty', 'isnotempty'], {
          required: true,
        }),
        optional('right', 'value', { description: 'Value to compare with (not used by isempty/isnotempty; regex for matches)', variableType: 'string' }),
        optional('ignorecase', 'boolean', { default: 'false' }),
      ],
    },
    number: {
      description: 'Compares numbers.',
      params: [
        required('left', 'number', { description: 'Number or $variable$ to test', variableType: 'number' }),
        oneOf('operator', ['=', '!=', '>', '<', '>=', '<='], { required: true }),
        required('right', 'number', { description: 'Number or $variable$ to compare with', variableType: 'number' }),
      ],
    },
    boolean: {
      description: 'Checks a true/false value.',
      params: [
        // A value, not a boolean field: what is checked is nearly always a $variable$ (true/false also work).
        required('value', 'value', { description: 'The true/false $variable$ to check, e.g. $found$', variableType: 'boolean' }),
        oneOf('is', ['true', 'false'], { default: 'true', description: 'The condition holds when the value is this' }),
      ],
    },
    fileexists: { description: 'True when the file (or a file matching the wildcard) exists.', params: [WILDCARD_PATH('file')] },
    filenotexists: { description: 'True when no matching file exists.', params: [WILDCARD_PATH('file')] },
    folderexists: { description: 'True when the folder (or a matching folder) exists.', params: [WILDCARD_PATH('folder')] },
    foldernotexists: { description: 'True when no matching folder exists.', params: [WILDCARD_PATH('folder')] },
    windowexists: {
      description: 'True when the window is open (optionally waiting up to --timeout seconds).',
      params: [WINDOW, optional('timeout', 'number', { default: '0', description: 'Seconds to wait for the window' })],
    },
    windownotexists: {
      description: 'True when the window is not open (optionally waiting up to --timeout seconds for it to close).',
      params: [WINDOW, optional('timeout', 'number', { default: '0', description: 'Seconds to wait for the window to close' })],
    },
    elementexists: {
      description: 'True when the web element is shown on the page (optionally waiting up to --timeout seconds for it to appear). A missing element is simply false.',
      params: [BROWSER_TARGET, WEB_ELEMENT, WEB_FRAME, ...WEB_ELEMENT_PROPERTIES, CONDITION_WAIT('element to appear')],
    },
    elementnotexists: {
      description: 'True when the web element is hidden or not on the page (optionally waiting up to --timeout seconds for it to go away).',
      params: [BROWSER_TARGET, WEB_ELEMENT, WEB_FRAME, ...WEB_ELEMENT_PROPERTIES, CONDITION_WAIT('element to disappear')],
    },
    desktopelementexists: {
      description: 'True when the desktop element is in the window (optionally waiting up to --timeout seconds for it to appear). A missing element or window is simply false.',
      params: [...DESKTOP_ELEMENT, CONDITION_WAIT('element to appear')],
    },
    desktopelementnotexists: {
      description: 'True when the desktop element is not in the window (optionally waiting up to --timeout seconds for it to go away).',
      params: [...DESKTOP_ELEMENT, CONDITION_WAIT('element to disappear')],
    },
    imageexists: {
      description: 'True when the picture is on the screen or in the window (optionally waiting up to --timeout seconds for it to appear).',
      params: [...SCREEN_IMAGE, CONDITION_WAIT('picture to appear')],
    },
    imagenotexists: {
      description: 'True when the picture is not on the screen (optionally waiting up to --timeout seconds for it to go away).',
      params: [...SCREEN_IMAGE, CONDITION_WAIT('picture to disappear')],
    },
  },
};

/** `set --type:<type> --value`: what the initial value looks like (see dsl/values.ts). */
const INITIAL_VALUE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  string: 'Initial text; may contain $variables$',
  number: 'Initial number, e.g. 42 or 3.14 (default 0)',
  boolean: 'true or false (default false)',
  datetime: 'now or a date/time like 2026-09-30 14:30:00 (default now)',
  list: 'JSON array, e.g. ["a", "b", 3] (default empty)',
  dictionary: 'JSON object, e.g. {"name": "Ali", "age": 30} (default empty)',
  record: 'JSON object, e.g. {"Name": "Ali", "Age": 30} (default empty)',
  datatable: 'Columns and rows, e.g. {"columns": ["Name", "Age"], "rows": [["Ali", 30]]} (default empty)',
  file: 'File path',
  browser: 'A browser page variable ($page$)',
};

const definitions: readonly CommandDefinition[] = [
  // ── General ──
  {
    name: 'comment',
    category: 'Messages & Logs',
    kind: 'simple',
    description: 'Descriptive comment; has no effect on execution.',
    params: [required('text', 'string', { literal: true })],
  },
  {
    name: 'set',
    category: 'Variables',
    kind: 'simple',
    description: 'Declares or updates a variable.',
    params: [required('name', 'identifier', { description: 'Variable name' })],
    discriminator: {
      param: 'type',
      required: false,
      omittedLabel: 'Keep existing type',
      whenOmitted: {
        description: 'Updates an already declared variable.',
        params: [required('value', 'value', { description: 'New value' })],
      },
      variants: {
        ...Object.fromEntries(
          Object.entries(INITIAL_VALUE_DESCRIPTIONS).map(([type, description]) => [
            type,
            { params: [optional('value', 'value', { description, primary: true })] },
          ]),
        ),
        window: {
          params: [
            optional('path', 'string', { description: 'Application executable path (wildcards allowed)', pathType: 'file' }),
            optional('title', 'string', { description: 'Window title (wildcards allowed)', picker: 'window' }),
          ],
        },
        credential: {
          params: [
            required('vault', 'string', { description: 'Vault name', picker: 'vault' }),
            required('credential', 'string', { description: 'Credential name within the vault', picker: 'vaultCredential' }),
          ],
        },
      },
    },
  },
  {
    name: 'log',
    category: 'Messages & Logs',
    kind: 'simple',
    description: 'Writes a log entry.',
    params: [required('message', 'string'), oneOf('level', LOG_LEVELS, { default: 'info' })],
  },
  {
    name: 'logtofile',
    category: 'Messages & Logs',
    kind: 'simple',
    description: 'Writes a line of text to a file on the agent machine.',
    params: [
      required('file', 'string', { description: 'Log file path', pathType: 'file', newFile: true }),
      required('text', 'string', { description: 'Text to write (variables allowed)' }),
      optional('timestamp', 'boolean', { default: 'false', description: 'Prefix the line with the current date and time' }),
      optional('timestampformat', 'string', { default: 'yyyy-MM-dd HH:mm:ss', description: 'Date/time format for --timestamp' }),
      optional('append', 'boolean', { default: 'true', description: 'Add to the end of the file; false overwrites it' }),
      optional('encoding', 'string', { default: 'utf-8' }),
    ],
  },
  {
    name: 'messagebox',
    category: 'Messages & Logs',
    kind: 'simple',
    description: 'Displays a message dialog on the agent machine.',
    params: [
      optional('title', 'string', { default: 'Message Box' }),
      required('message', 'string'),
      oneOf('buttons', ['ok', 'yesno', 'okcancel', 'yesnocancel'], { default: 'ok' }),
      optional('autoclose', 'number', { description: 'Close automatically after this many seconds; the answer is then "timeout"' }),
      OUTPUT,
    ],
  },
  {
    name: 'prompt',
    category: 'Messages & Logs',
    kind: 'simple',
    description:
      'Asks the person at the agent machine for a value: text, a password, a number, one of a list of choices, or a file or folder. ' +
      'Cancelling the dialog fails the command (handle it with try/catch).',
    params: [
      optional('title', 'string', { default: 'Botream' }),
      required('message', 'string', { description: 'The question shown above the input' }),
      oneOf('type', ['text', 'password', 'number', 'choice', 'file', 'folder'], {
        default: 'text',
        description: 'password is hidden while typed and masked in logs; file and folder offer a Browse button',
      }),
      optional('options', 'value', { description: 'The choices of --type:choice: a list variable or comma-separated values' }),
      optional('default', 'value', { description: 'Value filled in when the dialog opens' }),
      OUTPUT_REQUIRED,
    ],
  },
  {
    name: 'delay',
    category: 'Wait & Delay',
    kind: 'simple',
    description: 'Pauses execution for a number of seconds or milliseconds.',
    params: [
      // Editors show one duration with a unit choice; it writes --seconds or --milliseconds.
      optional('seconds', 'number', { description: 'How long to wait, in seconds (fractions allowed, e.g. 1.5); use --milliseconds instead for milliseconds', picker: 'duration', primary: true }),
      optional('milliseconds', 'number', { description: 'How long to wait, in milliseconds (1000 = 1 second)', managedBy: 'seconds' }),
    ],
    requiresOneOf: ['seconds', 'milliseconds'],
  },
  {
    name: 'wait',
    category: 'Wait & Delay',
    kind: 'simple',
    description:
      'Waits until something happens: a file appears, a window closes, the screen changes, an element shows up… ' +
      'After --timeout the task goes on (with a warning) unless --failontimeout:true.',
    params: [
      TIMEOUT(30),
      optional('failontimeout', 'boolean', {
        default: 'false',
        description: 'true: the command fails when the time is up (the nearest catch handles it); false: the task goes on and --output tells what happened',
      }),
      optional('output', 'identifier', {
        description: 'Receives true when the wait succeeded, false on timeout',
      }),
    ],
    discriminator: {
      param: 'type',
      required: true,
      variants: {
        fileexists: { description: 'Until the file (or a file matching the wildcard) exists.', params: [WILDCARD_PATH('file')] },
        filenotexists: { description: 'Until no matching file exists (deleted or moved away).', params: [WILDCARD_PATH('file')] },
        folderexists: { description: 'Until the folder (or a matching folder) exists.', params: [WILDCARD_PATH('folder')] },
        foldernotexists: { description: 'Until no matching folder exists.', params: [WILDCARD_PATH('folder')] },
        windowexists: { description: 'Until the window is open.', params: [WINDOW] },
        windownotexists: { description: 'Until the window is closed.', params: [WINDOW] },
        screenchange: {
          description: 'Until the screen (or a window, or an area of it) changes, or until it stops changing.',
          params: [
            optional('window', 'variable', {
              description: 'Window to watch; the whole screen when empty. Mark area: drag a rectangle on the screen',
              picker: 'screenRegion',
              primary: true,
            }),
            oneOf('until', ['change', 'stable'], {
              default: 'change',
              description: 'change: until it looks different; stable: until it stays the same for --stablefor seconds',
            }),
            optional('stablefor', 'number', { default: '2', description: 'With --until:stable, seconds without any change' }),
            optional('x', 'number', { default: '0', description: 'Area to watch: left edge, relative to the window (or the screen)' }),
            optional('y', 'number', { default: '0', description: 'Area to watch: top edge, relative to the window (or the screen)' }),
            optional('width', 'number', { description: 'Area to watch: width in pixels (the whole window when empty)' }),
            optional('height', 'number', { description: 'Area to watch: height in pixels (the whole window when empty)' }),
            optional('tolerance', 'number', {
              default: '0',
              description: 'Percent of pixels that may change without counting, e.g. 1 ignores a blinking cursor or clock',
            }),
          ],
        },
        desktopelement: { description: 'Until the desktop element appears.', params: DESKTOP_ELEMENT },
        desktopelementgone: { description: 'Until the desktop element disappears.', params: DESKTOP_ELEMENT },
        element: { description: 'Until the web element is visible.', params: [BROWSER_TARGET, WEB_ELEMENT, WEB_FRAME, ...WEB_ELEMENT_PROPERTIES] },
        elementgone: { description: 'Until the web element is hidden or removed from the page.', params: [BROWSER_TARGET, WEB_ELEMENT, WEB_FRAME, ...WEB_ELEMENT_PROPERTIES] },
        image: { description: 'Until the picture is on the screen (or in the window).', params: SCREEN_IMAGE },
        imagegone: { description: 'Until the picture is gone from the screen (a spinner, a "Please wait" banner).', params: SCREEN_IMAGE },
        pageload: { description: 'Until the web page has loaded.', params: [BROWSER_TARGET] },
        url: { description: 'Until the page URL matches.', params: [BROWSER_TARGET, required('value', 'string', { description: 'URL pattern (wildcards allowed)' })] },
      },
    },
  },
  {
    name: 'input',
    category: 'Variables',
    kind: 'simple',
    description: 'Declares a task input parameter. Must be at the top of the task.',
    params: [
      required('name', 'identifier'),
      oneOf('type', VARIABLE_TYPES, { required: true }),
      optional('default', 'value', { description: 'Used when the caller passes no value; written like set --value', primary: true }),
      optional('required', 'boolean', { default: 'true' }),
    ],
  },
  {
    name: 'output',
    category: 'Variables',
    kind: 'simple',
    description: 'Declares a task output parameter. Must be at the top of the task.',
    params: [required('name', 'identifier'), oneOf('type', VARIABLE_TYPES, { required: true })],
  },

  // ── Flow control ──
  {
    name: 'step',
    category: 'Flow Control',
    kind: 'block',
    description: 'Groups commands into a named step. It does nothing itself: the commands inside run in order.',
    params: [optional('description', 'string', { description: 'What this step does, e.g. "Log in to the portal"', literal: true })],
  },
  {
    name: 'if',
    category: 'Condition',
    kind: 'block',
    description: 'Runs the enclosed commands when a condition is true.',
    params: [],
    discriminator: CONDITION_DISCRIMINATOR,
    clauses: ['elseif', 'else'],
  },
  {
    name: 'loop',
    category: 'Loop',
    kind: 'block',
    description: 'Repeats the enclosed commands.',
    params: [
      optional('measure', 'boolean', {
        default: 'false',
        description: 'Record every round for the performance report: start, end, robot, units, human time against robot time (Administration → Performance)',
      }),
      optional('unitcount', 'number', { default: '1', description: 'Measured rounds: business transactions one round handles (e.g. invoices in the batch)' }),
      optional('humanseconds', 'number', { description: 'Measured rounds: seconds a person needs for one unit of this work' }),
      optional('businessunit', 'string', { description: "Measured rounds: business unit to report under (the task's unit when empty)", picker: 'businessUnit' }),
    ],
    discriminator: {
      param: 'type',
      required: true,
      variants: {
        range: {
          params: [
            required('from', 'number'),
            required('to', 'number'),
            optional('step', 'number', { default: '1' }),
            required('variable', 'identifier', { description: 'The current number: --from, then --from + --step… up to --to' }),
          ],
        },
        times: {
          description: 'Runs the enclosed commands a fixed number of times (0 or less: not at all).',
          params: [required('times', 'number', { description: 'How many times, e.g. 5 or $count$', primary: true }), LOOP_INDEX],
        },
        list: { params: [required('list', 'variable', { variableType: 'list' }), required('variable', 'identifier'), LOOP_INDEX] },
        datatable: {
          description: 'Runs once per row of a datatable variable (e.g. from capture --action:gettable, database --action:query or csv --action:read).',
          params: [
            required('table', 'variable', { description: 'The datatable variable', variableType: 'datatable' }),
            required('variable', 'identifier', { description: 'The current row: $row.Column$' }),
            LOOP_INDEX,
          ],
        },
        condition: {
          params: [
            required('condition', 'expression'),
            oneOf('check', ['before', 'after'], {
              default: 'before',
              description: 'before: the condition is tested before every round (the body may never run); after: the body runs once first and the condition is tested after every round (do-while)',
            }),
          ],
        },
        excelrows: {
          params: [
            EXCEL_SESSION,
            optional('sheet', 'string', { description: 'Defaults to the active sheet' }),
            optional('header', 'boolean', { default: 'true', description: 'First row holds column names' }),
            required('variable', 'identifier'),
            LOOP_INDEX,
          ],
        },
        eachfile: {
          params: [
            required('folder', 'string', { pathType: 'folder' }),
            optional('filter', 'string', { default: '*.*' }),
            SUBFOLDER,
            required('variable', 'identifier'),
            LOOP_INDEX,
          ],
        },
        eachfolder: { params: [required('folder', 'string', { pathType: 'folder' }), SUBFOLDER, required('variable', 'identifier'), LOOP_INDEX] },
        queue: {
          description:
            'Takes work items from a queue until it is empty, one per round: an item whose round ends normally is completed, one whose round fails is failed (and retried later while the queue allows) while the loop goes on with the next item.',
          params: [
            QUEUE_NAME,
            required('variable', 'identifier', { description: 'The work item: $item.Data.Field$, $item.Reference$, $item.Id$, $item.Attempt$' }),
            LOOP_INDEX,
          ],
        },
        mail: {
          description:
            'Runs once per e-mail of a mailbox folder that matches the filters, newest first. The messages are read when the loop starts ' +
            '(as mail --action:read); inside, mail --action:saveattachments, move, markread or delete --id:$msg.Id$ work on the current one.',
          params: [
            ...MAILBOX,
            ...MAIL_FILTERS,
            optional('max', 'number', { default: '50', description: 'At most this many messages' }),
            optional('markread', 'boolean', { default: 'false', description: 'Mark all the messages read when the loop starts (before the rounds run)' }),
            required('variable', 'identifier', {
              description: 'The current message: $msg.Subject$, $msg.From$, $msg.FromName$, $msg.To$, $msg.Cc$, $msg.Date$, $msg.Body$, $msg.HtmlBody$, $msg.IsRead$, $msg.Attachments$, $msg.Id$',
            }),
            LOOP_INDEX,
          ],
        },
      },
    },
  },
  {
    name: 'try',
    category: 'Error Handling',
    kind: 'block',
    description:
      'Error handling block. The catch section runs when a command fails (catch --error:err puts the details in $err$); ' +
      'the finally section always runs afterwards, error or not (e.g. to close a browser or a workbook).',
    params: [],
    clauses: ['catch', 'finally'],
    requiresOneClauseOf: ['catch', 'finally'],
  },
  {
    name: 'switch',
    category: 'Condition',
    kind: 'block',
    description:
      'Runs the commands of the first case whose value equals the switch value (compared as text; numbers such as 1 and 1.0 are equal), ' +
      'or the default section when no case matches.',
    params: [
      required('value', 'value', { description: 'The value the cases are compared with, e.g. $status$' }),
      optional('ignorecase', 'boolean', { default: 'false', description: 'true: Approved, APPROVED and approved are the same' }),
    ],
    clauses: ['case', 'default'],
    requiresOneClauseOf: ['case'],
    sectionsOnly: true,
  },
  {
    name: 'retry',
    category: 'Error Handling',
    kind: 'block',
    description:
      'Runs the enclosed commands again when one of them fails, up to --times attempts in all; with --until, also while that condition is false after them. ' +
      'After the last attempt the error goes on as usual (an enclosing try/catch handles it). Business errors (throw --type:business) are not retried.',
    params: [
      optional('times', 'number', { default: '3', description: 'Attempts in all, the first one included (3 = the first run and up to 2 more)', primary: true }),
      optional('interval', 'number', { default: '1', description: 'Seconds to wait before the next attempt' }),
      optional('until', 'expression', {
        description: 'Also try again while this condition is false after the commands ran, e.g. $status$ = "done" (written like if --condition)',
      }),
    ],
  },
  {
    name: 'onerror',
    category: 'Error Handling',
    kind: 'block',
    description:
      'Task error handler: runs only when an error that no catch handled is about to fail the task (after the failure screenshot is taken), with the error in --error; ' +
      'then the run fails (or ends as completed with --then:complete). One per task, on the main level, usually at the end. Stopping the task does not run it.',
    params: [
      optional('error', 'identifier', {
        default: 'error',
        description: 'Variable that receives the error as a record: Message, Type, CommandLine, CommandType, Timestamp (e.g. $error.Message$)',
        primary: true,
      }),
      oneOf('then', ['fail', 'complete'], {
        default: 'fail',
        primary: true,
        description:
          'After the handler: fail - the run ends as failed with the original error; complete - the error counts as handled and the run ends as completed (with a warning in the log)',
      }),
    ],
  },
  { name: 'break', category: 'Loop', kind: 'simple', description: 'Exits the current loop.', params: [] },
  {
    name: 'continue',
    category: 'Loop',
    kind: 'simple',
    description: 'Skips to the next loop iteration.',
    params: [],
  },
  {
    name: 'throw',
    category: 'Error Handling',
    kind: 'simple',
    description:
      'Raises an error: the nearest catch handles it (its --error variable holds the message), otherwise the task fails. ' +
      'Inside a catch section, without --message it passes the caught error on.',
    params: [
      optional('message', 'string', {
        description: 'Error message, e.g. "Invoice $no$ has no total"; inside catch, empty re-throws the caught error',
        primary: true,
      }),
      oneOf('type', ['business', 'system'], {
        default: 'business',
        description:
          'business: a rule of the process is broken (bad data, missing approval) - never retried, the item is skipped. system: the application or network failed - retried like other technical errors',
      }),
    ],
  },
  {
    name: 'runtask',
    category: 'Flow Control',
    kind: 'simple',
    description: 'Calls another task. Map inputs with --inputName:value and outputs with --outputNameTo:variable.',
    params: [
      required('name', 'string', {
        description: 'Task to call: its name, or its folder path when several folders have a task of that name (Finance/Invoices/Import)',
        picker: 'task',
      }),
    ],
    allowsExtraParams: true,
  },
  {
    name: 'stoptask',
    category: 'Flow Control',
    kind: 'simple',
    description:
      'Stops the run here, successfully: the commands after it do not run (finally sections still do) and the outputs are returned. ' +
      'With --name it stops the running runs of another task instead.',
    params: [
      optional('message', 'string', { description: 'Why the run stops, written to the log', primary: true }),
      oneOf('scope', ['run', 'task'], {
        default: 'run',
        description: 'run: the whole run, including the tasks that called this one. task: only this task; a called task returns to its caller',
      }),
      optional('name', 'string', {
        description: 'Another task to stop: every run of it that is waiting or running, on any agent (its name, or folder path when several folders have it)',
        picker: 'task',
      }),
      optional('output', 'identifier', { description: 'With --name: variable that receives how many runs were stopped' }),
    ],
  },
  {
    name: 'pausetask',
    category: 'Flow Control',
    kind: 'simple',
    description:
      'Pauses the run until someone resumes it: Run in the progress window on the agent machine, Resume on the run’s page in the web app, or resumetask. ' +
      'With --name it pauses the running runs of another task instead.',
    params: [
      optional('message', 'string', { description: 'Shown while the run waits, e.g. "Check the invoice, then press Run"', primary: true }),
      optional('timeout', 'number', { default: '0', description: 'Seconds after which the run goes on by itself; 0 waits until resumed' }),
      optional('name', 'string', {
        description: 'Another task to pause: every run of it that is running, on any agent (resume it with resumetask or in the web app)',
        picker: 'task',
      }),
      optional('output', 'identifier', { description: 'With --name: variable that receives how many runs were paused' }),
    ],
  },
  {
    name: 'resumetask',
    category: 'Flow Control',
    kind: 'simple',
    description: 'Resumes the paused runs of another task (paused by pausetask, in the progress window or in the web app).',
    params: [
      required('name', 'string', { description: 'The task to resume: its name, or folder path when several folders have it', picker: 'task', primary: true }),
      optional('output', 'identifier', { description: 'Variable that receives how many runs were resumed' }),
    ],
  },
  {
    name: 'queue',
    category: 'Flow Control',
    kind: 'simple',
    description: 'Work queues: items (invoices, orders…) added by one task and processed one at a time by others, with retries. Queues are created on the Queues page.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        add: {
          description: 'Adds a work item; --output receives its id.',
          params: [
            QUEUE_NAME,
            required('data', 'value', { description: 'The item: a record ($invoice$) or any value' }),
            optional('reference', 'string', { description: 'Business key (invoice number…): an item with the same reference that is new, in progress or completed is not added again' }),
            optional('priority', 'number', { default: '0', description: 'Higher runs first' }),
            optional('due', 'value', {
              description: "Deadline (SLA) of the item, a date/time such as $invoice.DueDate$; midnight means the end of that day. Empty: the queue's SLA, if it has one",
            }),
            OUTPUT,
          ],
        },
        next: {
          description: 'Takes the next new item (highest priority, then the earliest deadline, then the oldest) and marks it in progress for this run; the record has Found false when the queue is empty.',
          params: [QUEUE_NAME, required('output', 'identifier', { description: 'Record: Found, Id, Reference, Data, Attempt, Priority, Due' })],
        },
        complete: { description: 'Marks the item taken by this run as completed.', params: [WORK_ITEM, optional('result', 'value', { description: 'Outcome kept with the item' })] },
        fail: {
          description: 'Marks the item as failed. By hand this is final (a business decision); with --retry:true it goes back to the queue while the queue has retries left.',
          params: [
            WORK_ITEM,
            required('reason', 'string', { description: 'Why it failed, e.g. $err.Message$ of a catch --error:err' }),
            optional('retry', 'boolean', { default: 'false', description: 'true: a technical failure, try the item again later (within the queue’s retries)' }),
          ],
        },
        count: { params: [QUEUE_NAME, oneOf('status', ['new', 'inprogress', 'completed', 'failed'], { description: 'All items when empty' }), OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'humantask',
    category: 'Flow Control',
    kind: 'simple',
    description:
      'Asks a person in the Inbox of the web app: a form to check, correct or fill in (e.g. an invoice the ai command read, next to its PDF) and buttons such as Approve and Reject. ' +
      'The result record has the fields, Outcome (the button pressed), CompletedBy, CompletedAt, TaskId and TaskStatus.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ask: {
          description: 'Creates the task and waits until someone completes it; --output receives the result record.',
          params: [...HUMAN_TASK_FORM, HUMAN_TASK_WAIT, required('output', 'identifier', { description: 'Record: the fields, Outcome, CompletedBy, CompletedAt, TaskId, TaskStatus' })],
        },
        create: {
          description: 'Creates the task and goes on at once; --output receives its id, for wait or get later.',
          params: [...HUMAN_TASK_FORM, optional('timeout', 'number', { default: '0', description: 'Minutes after which the task expires; 0: it stays until completed' }), OUTPUT_REQUIRED],
        },
        wait: {
          description: 'Waits until the task is completed (or cancelled, or expired); --output receives the result record.',
          params: [HUMAN_TASK_ID, HUMAN_TASK_WAIT, required('output', 'identifier', { description: 'Record: the fields, Outcome, CompletedBy, CompletedAt, TaskId, TaskStatus' })],
        },
        get: {
          description: 'Reads the task now without waiting: TaskStatus is Open, Completed, Cancelled or Expired.',
          params: [HUMAN_TASK_ID, OUTPUT_REQUIRED],
        },
        cancel: { description: 'Takes an open task out of the Inbox.', params: [HUMAN_TASK_ID] },
      },
    },
  },

  // ── Web ──
  {
    name: 'browser',
    category: 'Web',
    kind: 'simple',
    description: 'Manages browser sessions.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        open: {
          params: [
            optional('url', 'string'),
            oneOf('browser', ['default', 'chrome', 'edge', 'firefox'], {
              default: 'default',
              description: "Browser to open; 'default' uses the agent machine's default browser",
            }),
            optional('headless', 'boolean', { default: 'false' }),
            optional('output', 'identifier', { description: 'Variable for this browser; other web commands target it with --browser:$name$' }),
          ],
        },
        navigate: { params: [BROWSER_TARGET, required('url', 'string')] },
        scroll: {
          description: 'Turns the mouse wheel over the middle of the page, as the user would (pages that load more as they scroll react too).',
          params: [BROWSER_TARGET, WHEEL_AMOUNT],
        },
        ...variantsWith(['close', 'refresh', 'back', 'forward'], [BROWSER_TARGET]),
        screenshot: { params: [BROWSER_TARGET, required('screenshot', 'string', { description: 'Screenshot file path', pathType: 'file', newFile: true })] },
        ...variantsWith(['getcurrenturl', 'gettitle'], [BROWSER_TARGET, OUTPUT_REQUIRED]),
        executejs: { params: [BROWSER_TARGET, required('script', 'string'), OUTPUT] },
        newtab: { description: 'Opens a new tab in the browser; the following commands act on it.', params: [BROWSER_TARGET, optional('url', 'string')] },
        switchtab: {
          description: 'Makes another tab (or pop-up) of the browser the one commands act on; --browser:$variable$ then means that tab.',
          params: [
            BROWSER_TARGET,
            optional('title', 'string', { primary: true, description: 'Title of the tab (wildcards: *Invoice*)' }),
            optional('url', 'string', { primary: true, description: 'Address of the tab (wildcards: *orders/new*); used with or instead of the title' }),
            TIMEOUT(30),
          ],
        },
        closetab: { description: 'Closes the current tab; the previous one becomes current.', params: [BROWSER_TARGET] },
        gettabs: { description: 'The tabs of the browser as records (Title, Url, IsCurrent).', params: [BROWSER_TARGET, OUTPUT_REQUIRED] },
        ondialog: {
          description: 'How alert, confirm and prompt dialogs of pages are answered from now on. Without this command they are dismissed (Cancel).',
          params: [
            optional('accept', 'boolean', { default: 'true', description: 'true answers OK, false Cancel' }),
            optional('text', 'string', { description: 'Text typed into prompt dialogs' }),
          ],
        },
        getlastdialog: { description: 'The message of the last dialog a page showed.', params: [OUTPUT_REQUIRED] },
        getcookies: { description: 'The cookies of the browser as records (Name, Value, Domain, Path, Expires).', params: [BROWSER_TARGET, OUTPUT_REQUIRED] },
        setcookie: {
          params: [
            BROWSER_TARGET,
            required('name', 'string'),
            required('value', 'string'),
            optional('domain', 'string', { description: "Site the cookie belongs to; the current page's site when empty" }),
            optional('path', 'string', { default: '/' }),
          ],
        },
        clearcookies: { params: [BROWSER_TARGET] },
      },
    },
  },
  {
    name: 'capture',
    category: 'Web',
    kind: 'simple',
    description: 'Interacts with a web page element.',
    params: [
      optional('window', 'variable', {
        description: 'Browser window by title (a set --type:window variable); used when --browser is not given',
        picker: 'windowVariable',
        primary: true,
      }),
      BROWSER_TARGET,
      WEB_ELEMENT,
      WEB_FRAME,
      ...WEB_ELEMENT_PROPERTIES,
      // Chosen next to the Capture button, so it is not a field of its own.
      oneOf('technology', WEB_TECHNOLOGIES, {
        default: 'auto',
        hidden: true,
        description:
          "How the element is found: html (the page; auto is the same) or uia (the browser's own windows and dialogs with UI Automation: " +
          '--dompath is then name=…, automationid=…, classname=… or an XPath in --window)',
      }),
      TIMEOUT(30),
      ...RETRY,
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(WEB_ELEMENT_SIMPLE_ACTIONS, []),
        settext: { description: 'Replaces the text of a field (formerly: type).', params: [required('value', 'string')] },
        appendtext: { description: 'Adds text after what a field already holds.', params: [required('value', 'string')] },
        scroll: {
          description: 'Turns the mouse wheel over the element: for lists, panels and tables that scroll inside the page.',
          params: [WHEEL_AMOUNT],
        },
        sendkeys: {
          description: 'Focuses the element and presses keys there, as the keyboard would: text, special keys and shortcuts.',
          params: [required('keys', 'keys', { description: 'Text and special keys in brackets, e.g. [TAB], [ESC], [CTRL+A], [DOWN][ENTER]. Use [[ for a literal [' })],
        },
        select: { description: 'Selects an option of a drop-down list by its value or text.', params: [required('value', 'string')] },
        selectindex: {
          description: 'Selects the option of a drop-down list at a position.',
          params: [required('index', 'number', { description: 'Position of the option: 1 = first' })],
        },
        getproperty: {
          description: 'Reads a property, a state (visible, enabled, checked), the selected option or the position of the element.',
          params: [
            required('property', 'string', { description: 'value, text, visible, checked, selectedtext, x, … or any attribute', suggestions: WEB_READABLE_PROPERTIES }),
            OUTPUT_REQUIRED,
          ],
        },
        setproperty: {
          params: [required('property', 'string', { description: 'value, text, innerhtml or any attribute', suggestions: WEB_WRITABLE_PROPERTIES }), required('value', 'string')],
        },
        getattribute: { params: [required('property', 'string', { description: 'Attribute name', suggestions: WEB_ATTRIBUTES }), OUTPUT_REQUIRED] },
        ...variantsWith(['gettext', 'exists'], [OUTPUT_REQUIRED]),
        gettable: {
          description:
            'Reads an HTML table into a datatable variable: capture the table, one of its cells, or an element that contains it. Loop over the rows with loop --type:datatable.',
          params: [
            optional('header', 'boolean', {
              default: 'true',
              description: 'The header row (thead, else the first row) names the columns; false: Column1, Column2… and every row is data',
            }),
            OUTPUT_REQUIRED,
          ],
        },
        extract: {
          description:
            'Reads repeating items (product cards, search results, list rows) into a datatable: --dompath matches every item, ' +
            'each column reads one value inside an item, and --next turns the pages. Made with the Extract data wizard.',
          excludes: ['properties', 'image', 'anchor', 'anchorposition', 'fallback', 'retry', 'retryinterval'],
          params: [
            required('columns', 'string', {
              description:
                'The columns as JSON: [{"name":"Title","path":".//h3","read":"text"}]. path is relative to the item (. is the item itself); ' +
                'read is text, value, href, src, html or any attribute name',
              picker: 'webExtract',
            }),
            optional('next', 'string', {
              description: 'Selector of the Next page button or link: after a page is read it is clicked, until it is missing or disabled. One page when empty',
            }),
            optional('maxpages', 'number', { default: '10', description: 'Pages to read at most (with --next)' }),
            optional('maxrows', 'number', { default: '0', description: 'Rows to read at most; 0 reads all' }),
            OUTPUT_REQUIRED,
          ],
        },
        screenshot: { params: [required('path', 'string', { description: 'Screenshot file path', pathType: 'file', newFile: true })] },
        upload: {
          description: 'Chooses files for an upload: on a file input, or on the button that opens the file dialog.',
          params: [required('file', 'string', { pathType: 'file', description: 'File to upload; several separated by commas' })],
        },
        download: {
          description: 'Clicks the element and saves the file the site then downloads; --output receives the saved file.',
          params: [
            required('path', 'string', { pathType: 'file', newFile: true, description: "File to save as, or a folder (the site's file name is used)" }),
            OUTPUT,
          ],
        },
      },
    },
  },

  // ── Desktop ──
  {
    name: 'window',
    category: 'Desktop',
    kind: 'simple',
    description: 'Manages application windows.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        open: {
          description: 'Starts a program and binds its window to a variable.',
          params: [
            required('path', 'string', { pathType: 'file', description: 'Program, e.g. notepad.exe or C:\\Apps\\erp.exe' }),
            optional('arguments', 'string'),
            optional('title', 'string', { description: 'Title of the window to wait for (wildcards); for launchers that open another program' }),
            TIMEOUT(30),
            required('output', 'identifier', { description: 'Variable for this window; desktop commands target it with --window:$name$' }),
          ],
        },
        attach: {
          description: 'Binds an already open window to a variable.',
          params: [
            optional('title', 'string', { description: 'Window title (wildcards: *Invoice*)', picker: 'window' }),
            optional('path', 'string', { pathType: 'file', description: 'Program (wildcards), e.g. erp.exe' }),
            TIMEOUT(30),
            required('output', 'identifier', { description: 'Variable for this window; desktop commands target it with --window:$name$' }),
          ],
        },
        ...variantsWith(['activate', 'close', 'maximize', 'minimize', 'restore'], [WINDOW]),
        resize: { params: [WINDOW, required('width', 'number'), required('height', 'number')] },
        move: { params: [WINDOW, required('x', 'number'), required('y', 'number')] },
        exists: { params: [WINDOW, OUTPUT_REQUIRED] },
        wait: { params: [WINDOW, TIMEOUT(30)] },
        getproperty: { params: [WINDOW, required('property', 'string', { description: 'Window property', suggestions: WINDOW_PROPERTIES }), OUTPUT_REQUIRED] },
        list: { params: [OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'desktop',
    category: 'Desktop',
    kind: 'simple',
    description: 'Interacts with desktop UI elements via Windows UI Automation.',
    params: [...DESKTOP_ELEMENT, TIMEOUT(30), ...RETRY],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(DESKTOP_ELEMENT_SIMPLE_ACTIONS, []),
        settext: { description: 'Replaces the text of a field (formerly: type).', params: [required('value', 'string')] },
        appendtext: { description: 'Adds text after what a field already holds.', params: [required('value', 'string')] },
        select: { params: [required('value', 'string')] },
        getproperty: {
          description: 'Reads a property, a state (enabled, checked, visible), the selected item or the position of the element.',
          params: [required('property', 'string', { description: 'Element property', suggestions: DESKTOP_PROPERTIES }), OUTPUT_REQUIRED],
        },
        setproperty: {
          params: [
            required('property', 'string', { description: 'Only value can be set', suggestions: [{ value: 'value', description: 'Text of an edit box' }] }),
            required('value', 'string'),
          ],
        },
        ...variantsWith(['exists', 'getchildren'], [OUTPUT_REQUIRED]),
      },
    },
  },

  {
    name: 'sendkeys',
    category: 'Desktop',
    kind: 'simple',
    description: 'Types text and special keys into a window. Special keys go in brackets: [ENTER], [TAB], [CTRL+C].',
    params: [
      WINDOW,
      required('keys', 'keys', { description: 'Text to type; special keys in brackets, e.g. Hello[ENTER] or [CTRL+A]. Use [[ for a literal [' }),
      optional('interval', 'number', { default: '0', description: 'Delay between keystrokes in milliseconds' }),
      optional('activate', 'boolean', { default: 'true', description: 'Bring the window to the front first' }),
    ],
  },
  {
    name: 'mouse',
    category: 'Desktop',
    kind: 'simple',
    description:
      'Clicks, moves, drags and scrolls the mouse at pixel positions: for programs whose elements cannot be captured ' +
      '(remote desktops, drawings). Prefer Capture where it works; positions break when the layout changes.',
    params: [
      optional('window', 'variable', {
        picker: 'windowVariable',
        description: 'Positions are counted from the top-left corner of this window, which is brought to the front; from the screen corner when empty',
      }),
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(
          ['click', 'doubleclick', 'rightclick', 'middleclick'],
          [
            optional('x', 'number', { primary: true, picker: 'screenPoint', description: 'Pixels from the left; where the pointer is when empty. Pick: click the point on the screen' }),
            optional('y', 'number', { primary: true, description: 'Pixels from the top' }),
          ],
        ),
        move: { params: [required('x', 'number', { picker: 'screenPoint', description: 'Pixels from the left. Pick: click the point on the screen' }), required('y', 'number', { description: 'Pixels from the top' })] },
        drag: {
          description: 'Presses the left button at x,y, moves to tox,toy and releases.',
          params: [
            required('x', 'number', { picker: 'screenPoint', description: 'Where to press. Pick: click the point on the screen' }),
            required('y', 'number'),
            required('tox', 'number', { picker: 'screenPoint', description: 'Where to release. Pick: click the point on the screen' }),
            required('toy', 'number'),
          ],
        },
        scroll: {
          params: [
            required('amount', 'number', { description: 'Wheel steps: positive scrolls up, negative down' }),
            optional('x', 'number', { picker: 'screenPoint', description: 'Scroll over this position; where the pointer is when empty. Pick: click the point on the screen' }),
            optional('y', 'number'),
          ],
        },
        getposition: { description: 'Where the pointer is, as a record with X and Y.', params: [OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'screenshot',
    category: 'Desktop',
    kind: 'simple',
    description: 'Saves a picture of the screen, of a window or of an area of either, e.g. as evidence when something goes wrong.',
    params: [
      required('file', 'string', { pathType: 'file', newFile: true, description: 'Picture to write: .png, .jpg or .bmp' }),
      optional('window', 'variable', {
        description: 'Window to take (brought to the front first); the whole screen when empty. Mark area: drag a rectangle on the screen',
        picker: 'screenRegion',
        primary: true,
      }),
      optional('x', 'number', { default: '0', description: 'Area: left edge, relative to the window (or the screen)' }),
      optional('y', 'number', { default: '0', description: 'Area: top edge, relative to the window (or the screen)' }),
      optional('width', 'number', { description: 'Area: width in pixels (the whole window when empty)' }),
      optional('height', 'number', { description: 'Area: height in pixels (the whole window when empty)' }),
      optional('output', 'identifier', { description: 'Variable that receives the path of the saved file' }),
    ],
  },
  {
    name: 'ocr',
    category: 'Desktop',
    kind: 'simple',
    description: "Reads text from the screen or a picture with Windows' built-in OCR: for applications and scans where elements cannot be captured (terminals, Citrix, images).",
    params: [
      optional('window', 'variable', {
        description: 'Window to read; the whole screen when empty (not with --file). Mark area: drag a rectangle on the screen',
        picker: 'screenRegion',
        primary: true,
      }),
      optional('x', 'number', { default: '0', description: 'Area: left edge, relative to the window (or the screen)' }),
      optional('y', 'number', { default: '0', description: 'Area: top edge, relative to the window (or the screen)' }),
      optional('width', 'number', { description: 'Area: width in pixels (the whole window when empty)' }),
      optional('height', 'number', { description: 'Area: height in pixels (the whole window when empty)' }),
      optional('file', 'string', { pathType: 'file', description: 'Read a picture file (.png, .jpg, .bmp, .tif) instead of the screen' }),
      optional('language', 'string', { description: 'OCR language installed in Windows, e.g. tr, en, de; the Windows display languages when empty' }),
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        read: { description: 'All the text, lines separated by line breaks.', params: [OUTPUT_REQUIRED] },
        readlines: { description: 'Each line with its position: Text, X, Y, Width, Height, CenterX, CenterY.', params: [OUTPUT_REQUIRED] },
        find: {
          description: 'Where a text is: a record with Found and the position (click it with mouse --x:$pos.CenterX$ --y:$pos.CenterY$).',
          params: [required('text', 'string', { description: 'Text to look for (part of a line, case does not matter)' }), OUTPUT_REQUIRED],
        },
        languages: { description: 'The OCR languages installed on the agent machine.', params: [OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'image',
    category: 'Desktop',
    kind: 'simple',
    description:
      'Finds a picture on the screen (a button, an icon, a logo) and clicks it or tells where it is: for screens whose elements cannot be captured (Citrix and remote desktops, canvas apps, games).',
    params: [
      ...SCREEN_IMAGE,
      optional('timeout', 'number', { description: 'Seconds to wait for the picture (default 10; exists: 0, does not wait)' }),
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        find: {
          description: 'Where the picture is: a record with Found, X, Y, Width, Height, CenterX, CenterY and Similarity (Found false when it did not appear in time).',
          params: [OUTPUT_REQUIRED],
        },
        exists: { description: 'true when the picture is on the screen.', params: [OUTPUT_REQUIRED] },
        ...variantsWith(['click', 'doubleclick', 'rightclick', 'hover'], [
          optional('offsetx', 'number', { default: '0', description: 'Pixels right of the picture’s centre (negative: left)' }),
          optional('offsety', 'number', { default: '0', description: 'Pixels below the picture’s centre (negative: above)' }),
        ]),
        waitvanish: { description: 'Waits until the picture is gone from the screen (a spinner, a "Please wait" banner); fails after --timeout.', params: [] },
      },
    },
  },
  {
    name: 'clipboard',
    category: 'Desktop',
    kind: 'simple',
    description: 'Reads and writes the text on the Windows clipboard, e.g. after sendkeys [CTRL+C].',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        settext: { params: [required('text', 'value')] },
        gettext: { description: 'The text on the clipboard (empty when it holds none).', params: [OUTPUT_REQUIRED] },
        clear: { params: [] },
      },
    },
  },

  // ── SAP ──
  {
    name: 'sap',
    category: 'SAP',
    kind: 'simple',
    description:
      'SAP GUI for Windows through SAP GUI Scripting: sign in, run transactions, fill fields, press buttons, read tables and the status bar. Components are addressed by their id (wnd[0]/usr/ctxtVBAK-AUART), as Capture or SAP’s script recorder gives them.',
    params: [SAP_SESSION],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        logon: {
          description: 'Opens a connection of SAP Logon (started when it is not running) and signs in; the session gets the --session name.',
          params: [
            required('connection', 'string', { description: 'The connection as SAP Logon lists it, e.g. "PRD - Production"', primary: true }),
            required('client', 'string', { description: 'The SAP client (Mandant), e.g. 100' }),
            required('credential', 'variable', { description: 'A credential variable (set --type:credential) with the SAP user and password', variableType: 'credential' }),
            optional('language', 'string', { description: 'Logon language, e.g. EN or TR; the user’s default when empty' }),
            oneOf('multiplelogon', ['continue', 'endothers', 'fail'], {
              default: 'continue',
              description: 'When the user is already signed in elsewhere: continue (keep the other sessions), endothers or fail',
            }),
            optional('timeout', 'number', { default: '60', description: 'Seconds to wait for SAP Logon to start' }),
          ],
        },
        attach: {
          description: 'Uses a session that is already open (signed in by hand or by single sign-on).',
          params: [
            optional('connection', 'string', { description: 'The connection’s description (wildcards: PRD*); the first open connection when empty', primary: true }),
            optional('sessionindex', 'number', { default: '1', description: 'Which window of the connection, 1 for the first' }),
          ],
        },
        starttransaction: { description: 'Starts a transaction, e.g. VA01 (/n is added by SAP).', params: [required('transaction', 'string', { description: 'Transaction code, e.g. VA01', primary: true })] },
        settext: { params: [SAP_ID, required('value', 'string', { description: 'The text to enter' })] },
        gettext: { params: [SAP_ID, OUTPUT_REQUIRED] },
        press: { description: 'Presses a button, a toolbar button or a menu entry.', params: [SAP_ID] },
        select: { description: 'Selects a radio button, a tab or a menu entry.', params: [SAP_ID] },
        setcheckbox: { params: [SAP_ID, required('value', 'boolean', { description: 'true to tick, false to clear' })] },
        setcombo: { description: 'Chooses an entry of a dropdown by its key or its text.', params: [SAP_ID, required('value', 'string', { description: 'Key or text of the entry' })] },
        sendkey: {
          description: 'Presses a function key in a window: Enter, F1–F12, Shift+F1–F12, Ctrl+F1–F12, or Back, Exit, Cancel, Save, Execute.',
          params: [
            required('key', 'string', { description: 'Enter, F8, Shift+F3, Back, Save, Execute… or a virtual key number', primary: true }),
            optional('window', 'string', { default: 'wnd[0]', description: 'The window: wnd[0] is the main window, wnd[1] a pop-up' }),
          ],
        },
        setfocus: { params: [SAP_ID] },
        doubleclick: {
          description: 'Double-clicks a component, or a cell of an ALV grid with --row and --column.',
          params: [SAP_ID, optional('row', 'number', { description: 'Grid row, 0 for the first' }), optional('column', 'string', { description: 'Grid column name, e.g. VBELN' })],
        },
        selectrows: {
          description: 'Selects rows of an ALV grid or a table control.',
          params: [SAP_ID, required('rows', 'string', { description: 'Row numbers, 0 for the first: "0,2,5" or a list variable' })],
        },
        exists: { description: 'true when the component is on the screen.', params: [SAP_ID, OUTPUT_REQUIRED] },
        getproperty: {
          params: [
            SAP_ID,
            required('property', 'string', {
              description: 'A scripting property, e.g. Text, Tooltip, Changeable, Type, Name',
              suggestions: [
                { value: 'Text', description: 'Visible text' },
                { value: 'Tooltip', description: 'Tooltip' },
                { value: 'Changeable', description: 'Whether it can be edited' },
                { value: 'Type', description: 'Component type, e.g. GuiTextField' },
                { value: 'Name', description: 'Field name' },
              ],
            }),
            OUTPUT_REQUIRED,
          ],
        },
        gettable: {
          description: 'Reads an ALV grid or a table control into a datatable (all rows, scrolling as needed).',
          params: [SAP_ID, optional('maxrows', 'number', { default: '10000', description: 'Read at most this many rows' }), OUTPUT_REQUIRED],
        },
        getstatusbar: {
          description: 'The message at the bottom of the window as a record: Type (S success, W warning, E error, A abort, I info) and Text.',
          params: [optional('failonerror', 'boolean', { default: 'false', description: 'Fail when the message is an error (E) or abort (A)' }), OUTPUT],
        },
        windowtitle: { params: [optional('window', 'string', { default: 'wnd[0]', description: 'The window: wnd[0] is the main window, wnd[1] a pop-up' }), OUTPUT_REQUIRED] },
        logoff: { description: 'Signs off and closes the connection (a session from attach is only forgotten).', params: [] },
      },
    },
  },

  // ── Data ──
  {
    name: 'variable',
    category: 'Variables',
    kind: 'simple',
    description:
      'Variable operations for every type in one command. Kept for existing tasks: new tasks use string, number, boolean, list, dictionary, datetime and datatable. Without --output, the result updates the variable in place.',
    supersededBy: ['string', 'number', 'boolean', 'list', 'dictionary', 'datetime', 'datatable'],
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        assign: { params: [NAME, required('value', 'value')] },
        // String
        substring: { params: [NAME, required('start', 'number'), optional('length', 'number'), OUTPUT] },
        replace: { params: [NAME, required('old', 'string'), required('new', 'string'), OUTPUT] },
        ...variantsWith(
          [
            'trim',
            'trimleft',
            'trimright',
            'uppercase',
            'lowercase',
            'titlecase',
            'length',
            'isempty',
            'isnumber',
            'tostring',
            'tonumber',
            'toboolean',
            'abs',
            'floor',
            'ceiling',
            'truncate',
            'sqrt',
            'not',
            'keys',
            'values',
            'rowcount',
            'columncount',
          ],
          [NAME, OUTPUT],
        ),
        todatetime: {
          description: 'Text → date/time (e.g. 2026-09-30 14:30 or with --format like dd.MM.yyyy).',
          params: [NAME, optional('format', 'string', { description: 'e.g. dd.MM.yyyy HH:mm; any common format when empty' }), OUTPUT],
        },
        between: {
          description: 'The text after the first --start and before the next --end (empty when either is not found).',
          params: [
            NAME,
            optional('start', 'string', { primary: true, description: 'Text before the part you want; from the beginning when empty' }),
            optional('end', 'string', { primary: true, description: 'Text after the part you want; to the end when empty' }),
            OUTPUT,
          ],
        },
        ...variantsWith(['base64encode', 'base64decode', 'urlencode', 'urldecode'], [NAME, OUTPUT]),
        hash: {
          description: 'The hash of the text as lowercase hex.',
          params: [NAME, oneOf('algorithm', ['md5', 'sha1', 'sha256', 'sha512'], { default: 'sha256' }), OUTPUT],
        },
        lastindexof: { description: 'Position of the last occurrence of --value in the text (-1 when missing).', params: [NAME, required('value', 'string'), OUTPUT] },
        repeat: { description: 'The text repeated --count times.', params: [NAME, required('count', 'number'), OUTPUT] },
        power: { description: 'The number raised to the power --value.', params: [NAME, required('value', 'number'), OUTPUT] },
        ...variantsWith(['startswith', 'endswith'], [NAME, required('value', 'string'), OUTPUT]),
        split: { params: [NAME, required('separator', 'string'), OUTPUT] },
        concat: { params: [NAME, required('value', 'value'), OUTPUT] },
        ...variantsWith(
          ['padleft', 'padright'],
          [NAME, required('totalwidth', 'number'), optional('paddingchar', 'string', { default: ' ' }), OUTPUT],
        ),
        insert: { params: [NAME, required('index', 'number'), required('value', 'value'), OUTPUT] },
        format: { params: [NAME, required('format', 'string'), optional('args', 'string'), OUTPUT] },
        ...variantsWith(['regex', 'regexmatch'], [NAME, required('pattern', 'string'), OUTPUT]),
        regexreplace: { params: [NAME, required('pattern', 'string'), required('replacement', 'string'), OUTPUT] },
        // Shared between types (string / list / number)
        contains: { params: [NAME, required('value', 'value'), OUTPUT] },
        remove: {
          description: 'String: --start/--length. List: --value.',
          params: [NAME, optional('start', 'number'), optional('length', 'number'), optional('value', 'value'), OUTPUT],
        },
        add: { description: 'Number: adds --value. List: appends --value.', params: [NAME, required('value', 'value'), OUTPUT] },
        // Number
        ...variantsWith(['increment', 'decrement'], [NAME, optional('by', 'number', { default: '1' })]),
        ...variantsWith(['subtract', 'multiply', 'divide', 'modulo', 'min', 'max'], [NAME, required('value', 'number'), OUTPUT]),
        round: { params: [NAME, optional('decimals', 'number', { default: '0' }), OUTPUT] },
        random: { params: [required('min', 'number'), required('max', 'number'), OUTPUT_REQUIRED] },
        // List
        ...variantsWith(['removeat', 'removerow'], [NAME, required('index', 'number')]),
        ...variantsWith(['clear', 'toggle'], [NAME]),
        reverse: { description: 'List or data table: rows in reverse order. Text: characters reversed.', params: [NAME, OUTPUT] },
        count: { params: [NAME, OUTPUT] },
        indexof: { description: 'Text: position of --value (-1 when missing). List: index of the item.', params: [NAME, required('value', 'value'), OUTPUT] },
        sort: {
          description: 'List: sorts the values. Data table (or list of records): sorts the rows by --column.',
          params: [NAME, optional('column', 'string'), optional('ascending', 'boolean', { default: 'true' }), OUTPUT],
        },
        ...variantsWith(['getat', 'getrow'], [NAME, required('index', 'number'), OUTPUT]),
        join: {
          description: 'List: the items as one text with --separator between them. Data table: joined with the table --with on the columns --on (see datatable --action:join).',
          params: [NAME, optional('separator', 'string', { default: ', ' }), optional('with', 'variable', { variableType: 'datatable' }), optional('on', 'string'), oneOf('type', ['inner', 'left', 'full']), OUTPUT],
        },
        setat: { params: [NAME, required('index', 'number'), required('value', 'value')] },
        // Dictionary
        addkey: { params: [NAME, required('key', 'string'), required('value', 'value')] },
        removekey: { params: [NAME, required('key', 'string')] },
        ...variantsWith(['getvalue', 'containskey'], [NAME, required('key', 'string'), OUTPUT]),
        // DateTime
        now: { params: [OUTPUT_REQUIRED] },
        ...variantsWith(
          ['adddays', 'addhours', 'addminutes', 'addseconds', 'addmonths', 'addyears'],
          [NAME, required('value', 'number'), OUTPUT],
        ),
        datediff: { params: [NAME, required('value', 'value'), OUTPUT] },
        parse: { params: [required('value', 'string'), optional('format', 'string'), OUTPUT_REQUIRED] },
        getpart: {
          params: [
            NAME,
            oneOf('part', ['year', 'month', 'day', 'hour', 'minute', 'second', 'millisecond', 'dayofweek', 'dayofyear'], {
              required: true,
            }),
            OUTPUT,
          ],
        },
        // Boolean
        ...variantsWith(['and', 'or'], [NAME, required('value', 'boolean'), OUTPUT]),
        // DataTable
        addrow: {
          description: 'Appends a row: a record variable or a JSON object, e.g. {"Name": "Ali", "Age": 30}. New keys become columns.',
          params: [NAME, required('value', 'value', { description: '$record$ or {"Column": value, ...}' })],
        },
        columns: { description: 'Column names as a list.', params: [NAME, OUTPUT] },
        addcolumn: { description: 'Adds a column: empty, or with --value for every row (a formula may use $row.Column$).', params: [NAME, required('column', 'string'), TABLE_COLUMN_VALUE] },
        removecolumn: { params: [NAME, required('column', 'string')] },
        distinct: { description: 'Rows without duplicates, as a new data table.', params: [NAME, TABLE_DISTINCT_COLUMNS, OUTPUT] },
        groupby: { description: 'One row per group with the --aggregates calculations, as a new data table.', params: [NAME, TABLE_GROUP_COLUMNS, TABLE_AGGREGATES, OUTPUT] },
        lookup: { description: 'The --return value of the first row whose --column equals --value.', params: [NAME, ...TABLE_LOOKUP, OUTPUT_REQUIRED] },
        aggregate: { description: 'The sum, count, average, minimum or maximum of a column.', params: [NAME, ...TABLE_AGGREGATE, OUTPUT_REQUIRED] },
        getcolumn: { description: 'The values of one column as a list.', params: [NAME, required('column', 'string'), OUTPUT] },
        getcell: { params: [NAME, required('index', 'number', { description: 'Row index, 0 for the first row' }), required('column', 'string'), OUTPUT] },
        setcell: {
          params: [
            NAME,
            required('index', 'number', { description: 'Row index, 0 for the first row' }),
            required('column', 'string'),
            required('value', 'value'),
          ],
        },
        filter: {
          description: 'Rows whose column matches, as a new data table.',
          params: [
            NAME,
            required('column', 'string'),
            oneOf('operator', ['=', '!=', '>', '<', '>=', '<=', 'contains', 'startswith', 'endswith'], { required: true }),
            required('value', 'value'),
            OUTPUT,
          ],
        },
      },
    },
  },
  {
    name: 'string',
    category: 'Variables',
    kind: 'simple',
    description: 'Text operations on a text variable. Without --output, the result replaces the variable.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(['trim', 'trimleft', 'trimright'], [TEXT_NAME, OUTPUT], 'Removes spaces, tabs and line breaks from both ends (trim), the start or the end.'),
        uppercase: { description: 'All letters as capitals.', params: [TEXT_NAME, OUTPUT] },
        lowercase: { description: 'All letters as small letters.', params: [TEXT_NAME, OUTPUT] },
        titlecase: { description: 'The first letter of every word as a capital.', params: [TEXT_NAME, OUTPUT] },
        replace: { description: 'Replaces every occurrence of --old with --new (case-sensitive).', params: [TEXT_NAME, required('old', 'string'), required('new', 'string'), OUTPUT] },
        substring: {
          description: 'Part of the text: from --start (0 = first character), --length characters (to the end when empty).',
          params: [TEXT_NAME, required('start', 'number'), optional('length', 'number'), OUTPUT],
        },
        between: {
          description: 'The text after the first --start and before the next --end (empty when either is not found).',
          params: [
            TEXT_NAME,
            optional('start', 'string', { primary: true, description: 'Text before the part you want; from the beginning when empty' }),
            optional('end', 'string', { primary: true, description: 'Text after the part you want; to the end when empty' }),
            OUTPUT,
          ],
        },
        concat: { description: 'Adds --value to the end of the text.', params: [TEXT_NAME, required('value', 'value'), OUTPUT] },
        insert: { description: 'Inserts --value at position --index (0 = before the first character).', params: [TEXT_NAME, required('index', 'number'), required('value', 'value'), OUTPUT] },
        remove: {
          description: 'Removes --length characters from --start (to the end when --length is empty).',
          params: [TEXT_NAME, required('start', 'number'), optional('length', 'number'), OUTPUT],
        },
        ...variantsWith(['padleft', 'padright'], [TEXT_NAME, required('totalwidth', 'number'), optional('paddingchar', 'string', { default: ' ' }), OUTPUT], 'Fills the text to --totalwidth characters with --paddingchar at the start (padleft) or the end, e.g. 42 → 00042.'),
        repeat: { description: 'The text repeated --count times.', params: [TEXT_NAME, required('count', 'number'), OUTPUT] },
        reverse: { description: 'The characters in reverse order.', params: [TEXT_NAME, OUTPUT] },
        split: { description: 'Splits the text at every --separator into a list.', params: [TEXT_NAME, required('separator', 'string'), OUTPUT_REQUIRED] },
        length: { description: 'Number of characters.', params: [TEXT_NAME, OUTPUT_REQUIRED] },
        isempty: { description: 'true when the text is empty or only spaces.', params: [TEXT_NAME, OUTPUT_REQUIRED] },
        isnumber: { description: 'true when the text is a number.', params: [TEXT_NAME, OUTPUT_REQUIRED] },
        ...variantsWith(['contains', 'startswith', 'endswith'], [TEXT_NAME, required('value', 'string'), OUTPUT_REQUIRED], 'true when the text contains, starts with or ends with --value (case-sensitive).'),
        indexof: { description: 'Position of the first --value (0 = first character, -1 when missing).', params: [TEXT_NAME, required('value', 'string'), OUTPUT_REQUIRED] },
        lastindexof: { description: 'Position of the last --value (-1 when missing).', params: [TEXT_NAME, required('value', 'string'), OUTPUT_REQUIRED] },
        regex: { description: 'Every match of the regular expression --pattern, as a list.', params: [TEXT_NAME, required('pattern', 'string'), OUTPUT_REQUIRED] },
        regexmatch: { description: 'true when the regular expression --pattern matches.', params: [TEXT_NAME, required('pattern', 'string'), OUTPUT_REQUIRED] },
        regexreplace: {
          description: 'Replaces the matches of --pattern with --replacement ($1 for a group).',
          params: [TEXT_NAME, required('pattern', 'string'), required('replacement', 'string'), OUTPUT],
        },
        format: {
          description: 'Puts the text and --args into --format: {0} is the text, {1}… the args, e.g. "Order {0} of {1}".',
          params: [TEXT_NAME, required('format', 'string'), optional('args', 'string', { description: 'Comma-separated values for {1}, {2}…' }), OUTPUT],
        },
        ...variantsWith(['base64encode', 'base64decode', 'urlencode', 'urldecode'], [TEXT_NAME, OUTPUT], 'Encodes or decodes the text as Base64 or for a URL.'),
        hash: { description: 'The hash of the text as lowercase hex.', params: [TEXT_NAME, oneOf('algorithm', ['md5', 'sha1', 'sha256', 'sha512'], { default: 'sha256' }), OUTPUT] },
        tonumber: { description: 'The text as a number (fails when it is not one).', params: [TEXT_NAME, OUTPUT_REQUIRED] },
        toboolean: { description: 'The text as true/false (true, yes, 1 / false, no, 0).', params: [TEXT_NAME, OUTPUT_REQUIRED] },
        todatetime: {
          description: 'The text as a date/time (e.g. 2026-09-30 14:30, or with --format like dd.MM.yyyy).',
          params: [TEXT_NAME, optional('format', 'string', { description: 'e.g. dd.MM.yyyy HH:mm; any common format when empty' }), OUTPUT_REQUIRED],
        },
      },
    },
  },
  {
    name: 'number',
    category: 'Variables',
    kind: 'simple',
    description: 'Calculations on a number variable. Without --output, the result replaces the variable.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(['increment', 'decrement'], [NUMBER_NAME, optional('by', 'number', { default: '1' })], 'Adds --by to the variable (increment) or takes it away (decrement), in place.'),
        add: { description: 'The number plus --value.', params: [NUMBER_NAME, required('value', 'number'), OUTPUT] },
        subtract: { description: 'The number minus --value.', params: [NUMBER_NAME, required('value', 'number'), OUTPUT] },
        multiply: { description: 'The number times --value.', params: [NUMBER_NAME, required('value', 'number'), OUTPUT] },
        divide: { description: 'The number divided by --value (fails on 0).', params: [NUMBER_NAME, required('value', 'number'), OUTPUT] },
        modulo: { description: 'The remainder of dividing by --value.', params: [NUMBER_NAME, required('value', 'number'), OUTPUT] },
        power: { description: 'The number raised to the power --value.', params: [NUMBER_NAME, required('value', 'number'), OUTPUT] },
        ...variantsWith(['min', 'max'], [NUMBER_NAME, required('value', 'number'), OUTPUT], 'The smaller (min) or larger (max) of the number and --value.'),
        round: { description: 'Rounded to --decimals places (halves away from zero).', params: [NUMBER_NAME, optional('decimals', 'number', { default: '0' }), OUTPUT] },
        ...variantsWith(['floor', 'ceiling', 'truncate'], [NUMBER_NAME, OUTPUT], 'Down (floor), up (ceiling) or toward zero (truncate) to a whole number.'),
        abs: { description: 'The number without its sign.', params: [NUMBER_NAME, OUTPUT] },
        sqrt: { description: 'The square root.', params: [NUMBER_NAME, OUTPUT] },
        random: { description: 'A random whole number from --min to --max.', params: [required('min', 'number'), required('max', 'number'), OUTPUT_REQUIRED] },
        format: {
          description: 'The number as text in a .NET format, e.g. {0:N2} → 1,234.50, {0:00000} → 00042 (invariant culture).',
          params: [NUMBER_NAME, required('format', 'string'), OUTPUT_REQUIRED],
        },
        tostring: { description: 'The number as text.', params: [NUMBER_NAME, OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'boolean',
    category: 'Variables',
    kind: 'simple',
    description: 'Logic on a true/false variable. Without --output, the result replaces the variable.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        toggle: { description: 'Turns true into false and false into true, in place.', params: [BOOLEAN_NAME] },
        not: { description: 'The opposite value.', params: [BOOLEAN_NAME, OUTPUT] },
        and: { description: 'true when both the variable and --value are true.', params: [BOOLEAN_NAME, required('value', 'boolean'), OUTPUT] },
        or: { description: 'true when the variable or --value is true.', params: [BOOLEAN_NAME, required('value', 'boolean'), OUTPUT] },
        tostring: { description: 'true or false as text.', params: [BOOLEAN_NAME, OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'list',
    category: 'Variables',
    kind: 'simple',
    description: 'Works with a list variable (index 0 is the first item). Without --output, the result replaces the variable.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        add: { description: 'Adds --value to the end.', params: [LIST_NAME, required('value', 'value'), OUTPUT] },
        insert: { description: 'Inserts --value at --index.', params: [LIST_NAME, required('index', 'number'), required('value', 'value'), OUTPUT] },
        setat: { description: 'Replaces the item at --index, in place.', params: [LIST_NAME, required('index', 'number'), required('value', 'value')] },
        remove: { description: 'Removes the first item equal to --value.', params: [LIST_NAME, required('value', 'value'), OUTPUT] },
        removeat: { description: 'Removes the item at --index, in place.', params: [LIST_NAME, required('index', 'number')] },
        clear: { description: 'Removes every item, in place.', params: [LIST_NAME] },
        getat: { description: 'The item at --index.', params: [LIST_NAME, required('index', 'number'), OUTPUT_REQUIRED] },
        count: { description: 'Number of items.', params: [LIST_NAME, OUTPUT_REQUIRED] },
        isempty: { description: 'true when the list has no items.', params: [LIST_NAME, OUTPUT_REQUIRED] },
        contains: { description: 'true when an item equals --value.', params: [LIST_NAME, required('value', 'value'), OUTPUT_REQUIRED] },
        indexof: { description: 'Index of the first item equal to --value (-1 when missing).', params: [LIST_NAME, required('value', 'value'), OUTPUT_REQUIRED] },
        sort: {
          description: 'Sorts the items (numbers by value, text alphabetically); a list of records by --column.',
          params: [LIST_NAME, optional('ascending', 'boolean', { default: 'true' }), optional('column', 'string', { description: 'For a list of records: the field to sort by' }), OUTPUT],
        },
        reverse: { description: 'The items in reverse order.', params: [LIST_NAME, OUTPUT] },
        join: { description: 'The items as one text with --separator between them, e.g. a, b, c.', params: [LIST_NAME, optional('separator', 'string', { default: ', ' }), OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'dictionary',
    category: 'Variables',
    kind: 'simple',
    description: 'Works with a dictionary or record variable (keys and their values). Without --output, the result replaces the variable.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        addkey: { description: 'Sets the value of --key (adds the key when it is new), in place.', params: [DICTIONARY_NAME, required('key', 'string'), required('value', 'value')] },
        removekey: { description: 'Removes --key, in place.', params: [DICTIONARY_NAME, required('key', 'string')] },
        getvalue: { description: 'The value of --key (fails when the key is missing).', params: [DICTIONARY_NAME, required('key', 'string'), OUTPUT_REQUIRED] },
        containskey: { description: 'true when --key exists.', params: [DICTIONARY_NAME, required('key', 'string'), OUTPUT_REQUIRED] },
        keys: { description: 'The keys as a list.', params: [DICTIONARY_NAME, OUTPUT_REQUIRED] },
        values: { description: 'The values as a list.', params: [DICTIONARY_NAME, OUTPUT_REQUIRED] },
        count: { description: 'Number of keys.', params: [DICTIONARY_NAME, OUTPUT_REQUIRED] },
        isempty: { description: 'true when there are no keys.', params: [DICTIONARY_NAME, OUTPUT_REQUIRED] },
        clear: { description: 'Removes every key, in place.', params: [DICTIONARY_NAME] },
      },
    },
  },
  {
    name: 'datetime',
    category: 'Variables',
    kind: 'simple',
    description: 'Dates and times: the current time, reading a date from text, adding time, differences, parts and formatting.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        now: { description: 'The current date and time of the agent machine.', params: [OUTPUT_REQUIRED] },
        parse: {
          description: 'A date/time read from text, e.g. 30.09.2026 with --format dd.MM.yyyy.',
          params: [required('value', 'string', { description: 'The text, e.g. $invoice.Date$' }), optional('format', 'string', { description: 'e.g. dd.MM.yyyy HH:mm; any common format when empty' }), OUTPUT_REQUIRED],
        },
        ...variantsWith(
          ['adddays', 'addhours', 'addminutes', 'addseconds', 'addmonths', 'addyears'],
          [DATETIME_NAME, required('value', 'number', { description: 'How many; negative goes back' }), OUTPUT],
          'Adds days, hours, minutes, seconds, months or years (negative values go back).',
        ),
        datediff: {
          description: 'Days from --value to the date (fractions for hours; negative when --value is later).',
          params: [DATETIME_NAME, required('value', 'value', { description: 'The other date: a $variable$ or a date like 2026-01-31' }), OUTPUT_REQUIRED],
        },
        getpart: {
          description: 'One part of the date as a number (dayofweek: 0 = Sunday).',
          params: [
            DATETIME_NAME,
            oneOf('part', ['year', 'month', 'day', 'hour', 'minute', 'second', 'millisecond', 'dayofweek', 'dayofyear'], { required: true }),
            OUTPUT_REQUIRED,
          ],
        },
        format: {
          description: 'The date as text in a format, e.g. dd.MM.yyyy, yyyy-MM-dd HH:mm or MMMM yyyy.',
          params: [DATETIME_NAME, required('format', 'string', { description: 'd day, M month, y year, H hour, m minute, s second; e.g. dd.MM.yyyy' }), OUTPUT_REQUIRED],
        },
      },
    },
  },
  {
    name: 'datatable',
    category: 'Variables',
    kind: 'simple',
    description: 'Works with a data table variable (rows with named columns; row 0 is the first). Without --output, the result replaces the variable.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        addrow: {
          description: 'Appends a row: a record variable or a JSON object, e.g. {"Name": "Ali", "Age": 30}. New keys become columns.',
          params: [TABLE_NAME, required('value', 'value', { description: '$record$ or {"Column": value, ...}' })],
        },
        removerow: { description: 'Removes the row at --index, in place.', params: [TABLE_NAME, required('index', 'number', { description: 'Row index, 0 for the first row' })] },
        getrow: { description: 'The row at --index as a record ($row.Column$).', params: [TABLE_NAME, required('index', 'number', { description: 'Row index, 0 for the first row' }), OUTPUT_REQUIRED] },
        getcell: { description: 'The value in row --index, column --column.', params: [TABLE_NAME, required('index', 'number', { description: 'Row index, 0 for the first row' }), TABLE_COLUMN(), OUTPUT_REQUIRED] },
        setcell: {
          description: 'Changes the value in row --index, column --column, in place.',
          params: [TABLE_NAME, required('index', 'number', { description: 'Row index, 0 for the first row' }), TABLE_COLUMN(), required('value', 'value')],
        },
        rowcount: { description: 'Number of rows.', params: [TABLE_NAME, OUTPUT_REQUIRED] },
        columncount: { description: 'Number of columns.', params: [TABLE_NAME, OUTPUT_REQUIRED] },
        columns: { description: 'The column names as a list.', params: [TABLE_NAME, OUTPUT_REQUIRED] },
        addcolumn: {
          description:
            'Adds a column, in place: empty, or with --value in every row. A formula is calculated for each row and $row.Column$ is that row\'s value, e.g. --value:=$row.Price$ * $row.Qty$.',
          params: [TABLE_NAME, required('column', 'string', { description: 'Name of the new column' }), TABLE_COLUMN_VALUE],
        },
        removecolumn: { description: 'Removes a column, in place.', params: [TABLE_NAME, TABLE_COLUMN()] },
        getcolumn: { description: 'The values of one column as a list.', params: [TABLE_NAME, TABLE_COLUMN(), OUTPUT_REQUIRED] },
        join: {
          description:
            'Joins the table with the table --with on matching --on columns, as a new data table: the columns of --with are added (a name already taken gets a suffix, e.g. Name_2). Numbers match numbers written as text; text ignores case.',
          params: [TABLE_NAME, TABLE_WITH, TABLE_ON, TABLE_JOIN_TYPE, OUTPUT],
        },
        distinct: {
          description: 'The rows without duplicates, as a new data table (the first of each is kept); with --columns only those columns are compared.',
          params: [TABLE_NAME, TABLE_DISTINCT_COLUMNS, OUTPUT],
        },
        groupby: {
          description:
            'One row per group of equal --columns values, with the --aggregates calculations (sum, count, avg, min, max, first, last), as a new data table, e.g. the total per department.',
          params: [TABLE_NAME, TABLE_GROUP_COLUMNS, TABLE_AGGREGATES, OUTPUT],
        },
        lookup: {
          description: 'Finds the first row whose --column equals --value and gives its --return column (or the whole row as a record); --default when no row matches.',
          params: [TABLE_NAME, ...TABLE_LOOKUP, OUTPUT_REQUIRED],
        },
        aggregate: {
          description: 'One number from a column: its sum, count, average (avg), minimum or maximum. Empty cells are skipped; avg/min/max of no values is empty.',
          params: [TABLE_NAME, ...TABLE_AGGREGATE, OUTPUT_REQUIRED],
        },
        filter: {
          description: 'The rows whose --column compares to --value, as a new data table.',
          params: [
            TABLE_NAME,
            TABLE_COLUMN(),
            oneOf('operator', ['=', '!=', '>', '<', '>=', '<=', 'contains', 'startswith', 'endswith'], { required: true }),
            required('value', 'value'),
            OUTPUT,
          ],
        },
        sort: { description: 'Sorts the rows by --column.', params: [TABLE_NAME, TABLE_COLUMN(), optional('ascending', 'boolean', { default: 'true' }), OUTPUT] },
        reverse: { description: 'The rows in reverse order.', params: [TABLE_NAME, OUTPUT] },
        isempty: { description: 'true when the table has no rows.', params: [TABLE_NAME, OUTPUT_REQUIRED] },
        clear: { description: 'Removes every row (the columns stay), in place.', params: [TABLE_NAME] },
      },
    },
  },
  {
    name: 'excel',
    category: 'Data',
    kind: 'simple',
    description:
      'Reads and writes Excel workbooks: .xlsx files directly (Excel does not need to be installed), or through an installed Microsoft Excel with --engine:excel (any format Excel opens, macros, refreshing data, PDF export).',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        open: {
          params: [
            required('file', 'string', { pathType: 'file' }),
            required('session', 'string', { description: 'Name for this workbook, used by the following excel commands' }),
            optional('sheet', 'string', { description: 'Sheet to activate' }),
            optional('create', 'boolean', { default: 'false', description: 'Create the file when it does not exist' }),
            oneOf('engine', ['file', 'excel'], {
              default: 'file',
              description:
                'file: reads and writes the .xlsx file itself (no Excel needed); excel: drives Microsoft Excel on the agent machine (needed for runmacro, refreshall, exportpdf and autofit; formulas are calculated by Excel)',
            }),
            optional('visible', 'boolean', { default: 'true', description: 'With --engine:excel: show the Excel window while the task works' }),
          ],
        },
        readcell: { params: [EXCEL_SESSION, required('col', 'value'), required('row', 'number'), OUTPUT_REQUIRED] },
        writeformula: {
          description: 'Puts a formula into a cell; readcell then gives its calculated value.',
          params: [EXCEL_SESSION, required('col', 'value'), required('row', 'number'), required('formula', 'string', { description: 'An Excel formula, e.g. =SUM(C2:C10) (written to the cell as it is, not calculated by Botream)', literal: true })],
        },
        find: {
          description: 'The cells holding a value, top to bottom, as records (Row, Column, ColumnLetter, Address, Value); an empty list when there is none.',
          params: [
            EXCEL_SESSION,
            required('value', 'value', { description: 'Value to look for (compared as text, ignoring case)' }),
            optional('col', 'value', { description: 'Search only this column (letter or number)' }),
            oneOf('match', ['exact', 'contains'], { default: 'exact' }),
            OUTPUT_REQUIRED,
          ],
        },
        writecell: { params: [EXCEL_SESSION, required('col', 'value'), required('row', 'number'), required('value', 'value')] },
        readrow: { params: [EXCEL_SESSION, required('row', 'number'), OUTPUT_REQUIRED] },
        writerow: { params: [EXCEL_SESSION, required('row', 'number'), required('data', 'variable', { variableType: 'list' })] },
        readcolumn: { params: [EXCEL_SESSION, required('col', 'value'), OUTPUT_REQUIRED] },
        readrange: {
          description: 'The cells as a data table whose columns are the first row; with --header:false a list of rows (each a list of values).',
          params: [
            EXCEL_SESSION,
            optional('range', 'string', { description: 'e.g. A1:D10; defaults to the used range' }),
            optional('header', 'boolean', { default: 'true', description: 'First row holds column names (rows become records)' }),
            OUTPUT_REQUIRED,
          ],
        },
        writerange: {
          description: 'Writes a data table (its column names first), a list of records or a list of lists, starting at --range.',
          params: [
            EXCEL_SESSION,
            required('range', 'string', { description: 'Top-left cell, e.g. A1' }),
            required('data', 'variable', { variableType: 'datatable' }),
            optional('header', 'boolean', { default: 'true', description: 'Write column names first (for record rows)' }),
          ],
        },
        formatcell: {
          params: [
            EXCEL_SESSION,
            required('range', 'string', { description: 'Cell or range, e.g. B2 or A1:D1' }),
            optional('bold', 'boolean'),
            optional('italic', 'boolean'),
            optional('fontsize', 'number'),
            optional('fontcolor', 'string', { description: 'Hex color, e.g. #FF0000' }),
            optional('backcolor', 'string', { description: 'Hex color, e.g. #FFFF00' }),
            optional('numberformat', 'string', { description: 'e.g. 0.00 or dd.MM.yyyy' }),
          ],
        },
        deleterow: { params: [EXCEL_SESSION, required('row', 'number')] },
        insertrow: { params: [EXCEL_SESSION, required('row', 'number'), optional('data', 'variable', { variableType: 'list' })] },
        ...variantsWith(['getrowcount', 'getcolumncount', 'getsheets'], [EXCEL_SESSION, OUTPUT_REQUIRED]),
        ...variantsWith(['createsheet', 'deletesheet', 'activatesheet'], [EXCEL_SESSION, required('sheet', 'string')]),
        save: { params: [EXCEL_SESSION] },
        saveas: { params: [EXCEL_SESSION, required('file', 'string', { pathType: 'file', newFile: true })] },
        close: { params: [EXCEL_SESSION, optional('save', 'boolean', { default: 'false', description: 'Save changes before closing' })] },
        runmacro: {
          description: 'Runs a VBA macro of the workbook (needs --engine:excel); --output receives what a Function returns.',
          params: [
            EXCEL_SESSION,
            required('macro', 'string', { description: 'The macro, e.g. Module1.FixFormats or FixFormats' }),
            optional('args', 'value', { description: 'Values passed to the macro: a list variable or comma-separated values' }),
            OUTPUT,
          ],
        },
        refreshall: {
          description: 'Refreshes every data connection, query and pivot table of the workbook and waits until they are done (needs --engine:excel).',
          params: [EXCEL_SESSION],
        },
        exportpdf: {
          description: 'Saves the active sheet or the whole workbook as a PDF (needs --engine:excel).',
          params: [
            EXCEL_SESSION,
            required('file', 'string', { pathType: 'file', newFile: true, description: 'The PDF to write, e.g. C:\\Reports\\Sales.pdf' }),
            oneOf('scope', ['sheet', 'workbook'], { default: 'sheet', description: 'sheet: the active sheet; workbook: every sheet' }),
          ],
        },
        autofit: {
          description: 'Makes the columns as wide as their contents (needs --engine:excel).',
          params: [EXCEL_SESSION, optional('range', 'string', { description: 'Columns or cells, e.g. A:D; the used range when empty' })],
        },
      },
    },
  },
  {
    name: 'xml',
    category: 'Data',
    kind: 'simple',
    description: 'Reads and edits XML documents with XPath.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        open: {
          params: [
            required('file', 'string', { pathType: 'file' }),
            required('session', 'string', { description: 'Name for this document, used by the following xml commands' }),
          ],
        },
        create: {
          params: [
            required('session', 'string', { description: 'Name for this document, used by the following xml commands' }),
            optional('root', 'string', { description: 'Root element name' }),
            optional('text', 'string', { description: 'XML text to load instead of an empty document' }),
          ],
        },
        getvalue: { params: [XML_SESSION, XPATH, OUTPUT_REQUIRED] },
        setvalue: { params: [XML_SESSION, XPATH, required('value', 'value')] },
        getattribute: { params: [XML_SESSION, XPATH, required('attribute', 'string'), OUTPUT_REQUIRED] },
        setattribute: { params: [XML_SESSION, XPATH, required('attribute', 'string'), required('value', 'value')] },
        removeattribute: { params: [XML_SESSION, XPATH, required('attribute', 'string')] },
        getnodes: { params: [XML_SESSION, XPATH, OUTPUT_REQUIRED] },
        count: { params: [XML_SESSION, XPATH, OUTPUT_REQUIRED] },
        addnode: {
          params: [
            XML_SESSION,
            required('xpath', 'string', { description: 'Parent element XPath' }),
            required('name', 'string', { description: 'New element name' }),
            optional('value', 'value'),
          ],
        },
        deletenode: { params: [XML_SESSION, XPATH] },
        getxml: { params: [XML_SESSION, optional('xpath', 'string', { description: 'Element to return; whole document when empty' }), OUTPUT_REQUIRED] },
        save: { params: [XML_SESSION] },
        saveas: { params: [XML_SESSION, required('file', 'string', { pathType: 'file', newFile: true })] },
        close: { params: [XML_SESSION, optional('save', 'boolean', { default: 'false', description: 'Save changes before closing' })] },
      },
    },
  },
  {
    name: 'json',
    category: 'Data',
    kind: 'simple',
    description:
      'Reads and builds JSON, e.g. the data a web service returned (restapi --output:$response$ → $response.Json$). ' +
      'Paths look like data.items[0].name.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        parse: { description: 'Turns JSON text into an object or list.', params: [required('text', 'value', { description: 'JSON text or a $variable$ holding it' }), OUTPUT_REQUIRED] },
        readfile: { description: 'Reads a .json file.', params: [required('file', 'string', { pathType: 'file' }), optional('encoding', 'string', { default: 'utf-8' }), OUTPUT_REQUIRED] },
        getvalue: {
          description: 'Reads the value at a path (an object or list stays one).',
          params: [
            JSON_SOURCE,
            JSON_PATH,
            optional('default', 'value', { description: 'Used when the path does not exist or is null; without it a missing path is an error' }),
            OUTPUT_REQUIRED,
          ],
        },
        setvalue: {
          description: 'Sets the value at a path in a variable; missing objects on the way are created.',
          params: [
            required('name', 'identifier', { description: 'Variable holding the JSON (created when it does not exist)' }),
            JSON_PATH,
            required('value', 'value'),
            oneOf('valuetype', ['auto', 'string', 'number', 'boolean', 'json'], {
              default: 'auto',
              description: 'auto: true/false, numbers and {…}/[…] get their JSON type; a $variable$ keeps its type',
            }),
          ],
        },
        remove: {
          description: 'Removes the key or list item at a path.',
          params: [required('name', 'identifier', { description: 'Variable holding the JSON' }), JSON_PATH],
        },
        ...variantsWith(['count', 'keys'], [JSON_SOURCE, JSON_PATH_OPTIONAL, OUTPUT_REQUIRED]),
        todatatable: {
          description: 'Turns a list of objects into a data table (e.g. for excel writerange or loop).',
          params: [JSON_SOURCE, JSON_PATH_OPTIONAL, OUTPUT_REQUIRED],
        },
        stringify: {
          description: 'Turns an object or list into JSON text (e.g. a request body).',
          params: [JSON_SOURCE, optional('indent', 'boolean', { default: 'false', description: 'Multi-line, indented text' }), OUTPUT_REQUIRED],
        },
        writefile: {
          description: 'Saves JSON to a file.',
          params: [
            JSON_SOURCE,
            required('file', 'string', { pathType: 'file', newFile: true }),
            optional('indent', 'boolean', { default: 'true', description: 'Multi-line, indented text' }),
            optional('encoding', 'string', { default: 'utf-8' }),
          ],
        },
      },
    },
  },
  {
    name: 'csv',
    category: 'Data',
    kind: 'simple',
    description: 'Reads CSV files into data tables and writes data tables as CSV. Every cell is read as text.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        read: {
          params: [
            required('file', 'string', { pathType: 'file' }),
            optional('delimiter', 'string', { default: 'auto', description: 'auto finds comma, semicolon, tab or |; or give the character (or its name: comma, semicolon, tab, pipe)' }),
            optional('header', 'boolean', { default: 'true', description: 'The first row holds the column names; otherwise they are Column1, Column2…' }),
            optional('encoding', 'string', { default: 'utf-8', description: 'e.g. utf-8 or windows-1254' }),
            OUTPUT_REQUIRED,
          ],
        },
        write: {
          params: [
            required('data', 'variable', { description: 'A data table (or a list of records)', variableType: 'datatable' }),
            required('file', 'string', { pathType: 'file', newFile: true }),
            optional('delimiter', 'string', { default: ',', description: 'One character (or its name: comma, semicolon, tab, pipe)' }),
            optional('header', 'boolean', { default: 'true', description: 'Write the column names as the first row' }),
            optional('encoding', 'string', { default: 'utf-8' }),
            optional('append', 'boolean', { default: 'false', description: 'Add the rows to an existing file (its header is not repeated)' }),
          ],
        },
      },
    },
  },
  {
    name: 'pdf',
    category: 'Data',
    kind: 'simple',
    description:
      'Reads the text of PDF files and merges, splits or extracts their pages (no PDF program needed). ' +
      'Scanned pages are images and have no text.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        gettext: {
          description: 'The text of the document, or of some of its pages.',
          params: [PDF_FILE, optional('pages', 'string', { description: `${PDF_PAGES_DESCRIPTION}; all pages when empty` }), PDF_PASSWORD, OUTPUT_REQUIRED],
        },
        getpagecount: { description: 'The number of pages.', params: [PDF_FILE, PDF_PASSWORD, OUTPUT_REQUIRED] },
        getinfo: {
          description: 'A record with PageCount, Title, Author, Subject, Keywords, Creator, Producer, CreatedDate, ModifiedDate and IsEncrypted.',
          params: [PDF_FILE, PDF_PASSWORD, OUTPUT_REQUIRED],
        },
        merge: {
          description: 'Joins PDF files into one, in the given order.',
          params: [
            required('files', 'value', { description: 'A list variable (e.g. from folder listfiles) or comma-separated paths' }),
            PDF_DESTINATION,
          ],
        },
        extractpages: {
          description: 'Writes some pages of a document to a new PDF, in the order given.',
          params: [PDF_FILE, required('pages', 'string', { description: PDF_PAGES_DESCRIPTION }), PDF_DESTINATION, PDF_PASSWORD],
        },
        split: {
          description: 'Writes every page to its own PDF (<name>_1.pdf, <name>_2.pdf, …); --output receives the list of files.',
          params: [PDF_FILE, required('folder', 'string', { pathType: 'folder', description: 'Folder for the page files (created when missing)' }), PDF_PASSWORD, OUTPUT],
        },
      },
    },
  },
  {
    name: 'document',
    category: 'Data',
    kind: 'simple',
    description:
      'Document understanding for scanned and digital documents (PDF, PNG, JPG, TIFF, BMP): reads the text with OCR where pages are images, ' +
      'and with the AI model set up in Settings → AI pulls fields and tables (e.g. invoice lines) out of it, sorts it into categories or answers a question about it. ' +
      'The model is called through the Botream server, so its key never reaches the robot.',
    params: [
      required('file', 'string', { pathType: 'file', primary: true, description: 'The document: a PDF (scanned or digital) or a picture (.png, .jpg, .tif, .bmp)' }),
      optional('pages', 'string', { description: `${PDF_PAGES_DESCRIPTION}; all pages when empty (PDF only)` }),
      PDF_PASSWORD,
      oneOf('ocr', ['auto', 'always', 'never'], {
        default: 'auto',
        description: 'auto: OCR only the pages that have no text (scans); always: OCR every page (e.g. a scan with a poor text layer); never: only the text layer',
      }),
      optional('language', 'string', { description: 'OCR language installed in Windows, e.g. tr, en, de; the Windows display languages when empty' }),
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ocr: {
          description: 'The text of the document; pages are separated by a line "--- Page n ---" when there are several.',
          params: [OUTPUT_REQUIRED],
        },
        extract: {
          description:
            'Pulls fields and tables out of the document into a record, e.g. --fields:"InvoiceNo, Date:date, Total:number, Lines:table(Description, Quantity:number, Amount:number)". ' +
            'Types: text (default), number, date, boolean, list, and table(columns), which becomes a data table. A field that is not in the document is empty.',
          params: [
            required('fields', 'string', { description: 'Comma-separated fields, each optionally :text, :number, :date, :boolean, :list or :table(Column, Column:number, …)' }),
            optional('required', 'string', { description: 'Comma-separated fields that must be found; the command fails (catch it with try or --onerror) when one is empty' }),
            optional('instructions', 'string', { description: 'Extra guidance, e.g. "Amounts are in TRY; dates are day/month/year; the supplier is the company at the top"' }),
            optional('vision', 'boolean', {
              default: 'true',
              description: 'Also send pictures of the first pages, so a model that reads images sees the layout and tables (models that do not read images get the text only)',
            }),
            TIMEOUT(180),
            ...RETRY,
            OUTPUT_REQUIRED,
          ],
        },
        classify: {
          description: 'Picks the category the document belongs to; the record has Label (one of the categories), Confidence (0 to 1) and Reason.',
          params: [
            required('categories', 'string', { description: 'Comma-separated categories, e.g. Invoice, Waybill, Contract, Other' }),
            optional('instructions', 'string', { description: 'Extra guidance for the model' }),
            optional('vision', 'boolean', { default: 'true', description: 'Also send pictures of the first pages to models that read images' }),
            TIMEOUT(180),
            ...RETRY,
            OUTPUT_REQUIRED,
          ],
        },
        ask: {
          description: 'Answers a question about the document in plain text.',
          params: [
            required('prompt', 'string', { description: 'The question or task, e.g. "Who signed this contract and until when is it valid?"' }),
            optional('instructions', 'string', { description: 'Extra guidance for the model' }),
            optional('vision', 'boolean', { default: 'true', description: 'Also send pictures of the first pages to models that read images' }),
            TIMEOUT(180),
            ...RETRY,
            OUTPUT_REQUIRED,
          ],
        },
        pagecount: { description: 'The number of pages (1 for a picture).', params: [OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'javascript',
    category: 'Scripts & Programs',
    kind: 'simple',
    description:
      'Runs JavaScript for quick calculations and data shaping. Inputs become variables in the script; ' +
      'what it returns goes to --output (objects as records, arrays as lists). No file or network access.',
    params: [
      required('code', 'string', {
        language: 'javascript',
        description: 'JavaScript; end with return <value>. console.log writes to the execution log',
      }),
      optional('inputs', 'string', {
        description: 'Task values the script sees, e.g. $price$,$items$,rate=0.18,total=$order.Total$',
      }),
      OUTPUT,
      TIMEOUT(30),
    ],
  },
  {
    name: 'database',
    category: 'Data',
    kind: 'simple',
    description: 'Runs database queries; results are stored as datatable variables.',
    params: [TIMEOUT(30), ...RETRY],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        connect: {
          params: [
            oneOf('provider', ['sqlserver', 'mysql', 'postgresql', 'oracle', 'sqlite'], { required: true }),
            required('connectionstring', 'string'),
            required('session', 'string', { description: 'Name for this connection, used by the following database commands' }),
          ],
        },
        disconnect: { params: [DB_SESSION] },
        ...variantsWith(['query', 'execute'], [DB_SESSION, required('query', 'string'), DB_PARAMS, OUTPUT]),
        callprocedure: { params: [DB_SESSION, required('procedure', 'string'), DB_PARAMS, OUTPUT] },
      },
    },
  },

  // ── Communication ──
  {
    name: 'mail',
    category: 'Email & API',
    kind: 'simple',
    description:
      'Sends email and works with a mailbox (IMAP): read lists messages as records; their Id is what ' +
      'saveattachments, move, delete and markread take. send uses the mail settings of the Botream server unless --smtp names another server. ' +
      'The account of a mailbox (or of --smtp) comes from a vault credential (--vault, --credential) or is typed in ' +
      '(--username, --password; the password is then stored in the task as plain text — prefer a credential).',
    params: [...RETRY],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        send: {
          description:
            'Sends a message. Without --smtp it goes out with the mail settings of the Botream server (Administration → Settings → Mail (SMTP)), ' +
            'so only --to, --subject and --body are needed. With --smtp it goes through that server with its own account. ' +
            'A failed send is not repeated by --retry once the server may have taken the message.',
          params: [
            required('to', 'string', { description: 'Recipients, separated by , or ;' }),
            required('subject', 'string'),
            required('body', 'string'),
            optional('attachment', 'string', { description: 'File paths, separated by , or ;', pathType: 'file' }),
            optional('cc', 'string', { description: 'Copy recipients, separated by , or ;' }),
            optional('bcc', 'string', { description: 'Blind copy recipients, separated by , or ;' }),
            optional('replyto', 'string', { description: 'Address that replies go to, when not the sender' }),
            oneOf('bodytype', ['text', 'html'], { default: 'text' }),
            oneOf('priority', ['low', 'normal', 'high'], { default: 'normal', description: 'Importance shown by mail programs' }),
            optional('from', 'string', {
              description: 'Sender address, e.g. bot@company.com or "Robot <bot@company.com>". Without --smtp: the sender address of the server\'s mail settings when empty',
            }),
            optional('smtp', 'string', {
              description: 'Your own SMTP server, e.g. smtp.gmail.com or smtp.office365.com. Leave empty to send with the mail settings of the Botream server',
              suggestions: SMTP_SERVERS,
            }),
            optional('port', 'number', { description: 'With --smtp: 587 (STARTTLS, usual), 465 (TLS) or 25 (internal relays)' }),
            { ...MAIL_VAULT, primary: false },
            optional('credential', 'value', {
              description: `With --smtp: ${MAIL_CREDENTIAL_DESCRIPTION}. Or type in --username and --password instead; leave all empty for a relay that takes mail without signing in`,
              picker: 'vaultCredential',
            }),
            ...MAIL_LOGIN,
            ...MAIL_CONNECTION,
            oneOf('authtype', ['password', 'oauth2', 'none'], {
              description: `With --smtp: password: sign in with the credential or --username/--password; none: send without signing in (relays); ${MAIL_OAUTH_DESCRIPTION}. When not set: password when --credential or --username is set, otherwise none`,
            }),
            ...MAIL_OAUTH,
          ],
        },
        read: {
          description: 'Messages of a folder, newest first, as a list of records (Id, From, FromName, To, Cc, Subject, Date, Body, HtmlBody, IsRead, Attachments).',
          params: [
            ...MAILBOX,
            ...MAIL_FILTERS,
            optional('max', 'number', { default: '50', description: 'At most this many messages' }),
            optional('markread', 'boolean', { default: 'false', description: 'Mark the returned messages as read' }),
            OUTPUT_REQUIRED,
          ],
        },
        count: {
          description: 'Number of messages in a folder that match the same filters as read (default: the unread ones).',
          params: [...MAILBOX, ...MAIL_FILTERS, OUTPUT_REQUIRED],
        },
        folders: {
          description: 'The full names of the mail folders of the account (e.g. INBOX, Archive/2024), as a list.',
          params: [...MAIL_ACCOUNT, OUTPUT_REQUIRED],
        },
        saveattachments: {
          description: 'Saves the attachments of a message into a folder; --output receives the list of files.',
          params: [
            ...MAILBOX,
            MAIL_ID,
            required('destination', 'string', { pathType: 'folder', description: 'Folder for the files (existing files are kept; a number is added to the name)' }),
            optional('filter', 'string', { default: '*', description: 'File name pattern, e.g. *.pdf' }),
            OUTPUT,
          ],
        },
        move: { params: [...MAILBOX, MAIL_ID, required('target', 'string', { description: 'Mail folder to move the message to, e.g. Processed' })] },
        delete: { params: [...MAILBOX, MAIL_ID] },
        markread: { params: [...MAILBOX, MAIL_ID, optional('read', 'boolean', { default: 'true', description: 'false marks the message as unread' })] },
      },
    },
  },
  {
    name: 'restapi',
    category: 'Email & API',
    kind: 'simple',
    description: 'Makes an HTTP request; the response is stored as a record variable.',
    params: [
      required('url', 'string'),
      optional('query', 'string', { description: 'Query string as comma-separated name=value pairs, e.g. page=1,search=$term$ (URL-encoded for you)' }),
      optional('headers', 'string', { description: 'Comma-separated Key=Value pairs' }),
      optional('body', 'value'),
      oneOf('bodytype', ['json', 'xml', 'text', 'formdata', 'urlencoded'], { default: 'json' }),
      optional('file', 'string', { description: 'File to upload (formdata)', pathType: 'file' }),
      optional('saveto', 'string', {
        pathType: 'file',
        newFile: true,
        description: 'Download: save the response to this file instead of reading it (the record then has File; an error answer stays in Body)',
      }),
      optional('credential', 'variable', { variableType: 'credential' }),
      oneOf('authtype', ['basic', 'bearer', 'apikey']),
      optional('apikey', 'string', { default: 'X-API-Key', description: 'API key header name' }),
      OUTPUT,
      TIMEOUT(30),
      ...RETRY,
      optional('followredirects', 'boolean', { default: 'true' }),
      optional('ignoresslerrors', 'boolean', { default: 'false' }),
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: variantsWith(['get', 'post', 'put', 'delete', 'patch', 'head', 'options'], []),
    },
  },

  // ── AI ──
  {
    name: 'ai',
    category: 'AI',
    kind: 'simple',
    description:
      'Asks the AI model set up in Settings → AI (answered through the Botream server, so the key never reaches the robot): ' +
      'answer a question, pull fields out of a document or an email, or sort a text into categories. ' +
      'The input is --input (text, or any variable) and/or --file (PDF text, a text file, or a picture for models that read images).',
    params: [
      optional('input', 'value', { description: 'What the model reads: text, or a variable (records and lists are sent as JSON), e.g. $mail.Body$' }),
      optional('file', 'string', { pathType: 'file', description: 'A file the model reads: PDF (its text), .txt/.csv/.json/.xml/.html/.eml, or a picture (.png, .jpg, .gif, .webp)' }),
      optional('instructions', 'string', { description: 'Extra guidance, e.g. "Amounts are in EUR; dates are day/month/year"' }),
      TIMEOUT(120),
      ...RETRY,
    ],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ask: {
          description: 'Answers a question about the input (or without one) in plain text.',
          params: [required('prompt', 'string', { description: 'The question or task, e.g. "Summarize this complaint in two sentences"' }), OUTPUT_REQUIRED],
        },
        extract: {
          description:
            'Pulls the fields out of the input into a record, e.g. --fields:"InvoiceNo, Date:date, Total:number, Lines:list". ' +
            'Types: text (default), number, date, boolean, list. A field that is not in the input is empty.',
          params: [required('fields', 'string', { description: 'Comma-separated field names, each optionally :text, :number, :date, :boolean or :list' }), OUTPUT_REQUIRED],
        },
        classify: {
          description: 'Picks the category the input belongs to; the record has Label (one of the categories), Confidence (0 to 1) and Reason.',
          params: [required('categories', 'string', { description: 'Comma-separated categories, e.g. Invoice, Complaint, Order, Other' }), OUTPUT_REQUIRED],
        },
      },
    },
  },
  // ── System ──
  {
    name: 'file',
    category: 'Files & Folders',
    kind: 'simple',
    description: 'File operations.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(
          ['copy', 'move'],
          [required('source', 'string', { pathType: 'file' }), required('destination', 'string', { pathType: 'file', newFile: true }), optional('overwrite', 'boolean', { default: 'false' })],
        ),
        rename: { params: [FILE_PATH, required('newname', 'string')] },
        delete: { params: [FILE_PATH] },
        ...variantsWith(['exists', 'getinfo'], [FILE_PATH, OUTPUT_REQUIRED]),
        read: { params: [FILE_PATH, optional('encoding', 'string', { default: 'utf-8' }), OUTPUT_REQUIRED] },
        write: {
          params: [
            FILE_PATH_TO_WRITE,
            required('content', 'value'),
            optional('encoding', 'string', { default: 'utf-8' }),
            oneOf('mode', ['overwrite', 'append'], { default: 'overwrite' }),
          ],
        },
        append: { params: [FILE_PATH_TO_WRITE, required('content', 'value'), optional('encoding', 'string', { default: 'utf-8' })] },
        tobase64: {
          description: 'Reads any file (PDF, picture, Excel…) as Base64 text, e.g. to send it in a restapi body.',
          params: [FILE_PATH, OUTPUT_REQUIRED],
        },
        frombase64: {
          description: 'Writes Base64 text (e.g. a file from an API answer) to a file, replacing it when it exists. Line breaks, a data URL prefix (data:…;base64,) and URL-safe Base64 are accepted.',
          params: [FILE_PATH_TO_WRITE, required('content', 'value', { description: 'The Base64 text, e.g. $response.Body.file$' })],
        },
        wait: { params: [FILE_PATH, TIMEOUT(60), ...RETRY] },
      },
    },
  },
  {
    name: 'folder',
    category: 'Files & Folders',
    kind: 'simple',
    description: 'Folder operations.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        ...variantsWith(['create', 'empty'], [FOLDER_PATH]),
        ...variantsWith(['copy', 'move'], [required('source', 'string', { pathType: 'folder' }), required('destination', 'string', { pathType: 'folder' })]),
        rename: { params: [FOLDER_PATH, required('newname', 'string')] },
        delete: { params: [FOLDER_PATH, optional('force', 'boolean', { default: 'false' })] },
        ...variantsWith(['exists', 'getinfo'], [FOLDER_PATH, OUTPUT_REQUIRED]),
        listfiles: {
          params: [FOLDER_PATH, optional('filter', 'string', { default: '*.*' }), SUBFOLDER, OUTPUT_REQUIRED],
        },
        listfolders: { params: [FOLDER_PATH, SUBFOLDER, OUTPUT_REQUIRED] },
      },
    },
  },
  {
    name: 'zip',
    category: 'Files & Folders',
    kind: 'simple',
    description: 'Compresses files and folders into a .zip file, extracts one and lists what is in it.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        compress: {
          description: 'Files go into the archive under their name, folders under their name with everything inside them.',
          params: [
            required('source', 'value', { description: 'A file, a folder, a list variable or comma-separated paths' }),
            required('destination', 'string', { pathType: 'file', newFile: true, description: 'Zip file to write (replaced when it exists)' }),
          ],
        },
        extract: {
          params: [
            required('file', 'string', { pathType: 'file', description: 'Zip file' }),
            required('destination', 'string', { pathType: 'folder', description: 'Folder to extract into (created when missing)' }),
            optional('overwrite', 'boolean', { default: 'true', description: 'Replace files that already exist' }),
          ],
        },
        list: {
          description: 'The paths of the files in the archive, as a list.',
          params: [required('file', 'string', { pathType: 'file', description: 'Zip file' }), OUTPUT_REQUIRED],
        },
      },
    },
  },
  {
    name: 'run',
    category: 'Scripts & Programs',
    kind: 'simple',
    description: 'Starts an external program, document or system command. The task goes on without waiting unless --waitforexit is true.',
    params: [
      required('program', 'string', { pathType: 'file' }),
      optional('arguments', 'string'),
      optional('workingdir', 'string', { pathType: 'folder' }),
      optional('waitforexit', 'boolean', {
        default: 'false',
        description: 'Wait until the program exits (for scripts and tools whose exit code or output you need)',
      }),
      TIMEOUT(60),
      optional('captureoutput', 'boolean', { default: 'false' }),
      OUTPUT,
    ],
  },
  {
    name: 'process',
    category: 'Scripts & Programs',
    kind: 'simple',
    description: 'Checks, lists, waits for and stops running programs.',
    params: [],
    discriminator: {
      param: 'action',
      required: true,
      variants: {
        exists: { description: 'true when the program is running.', params: [required('name', 'value', { description: PROCESS_NAME_DESCRIPTION }), OUTPUT_REQUIRED] },
        kill: {
          description: 'Stops every matching process without asking it to save; --output receives how many were stopped.',
          params: [
            required('name', 'value', { description: PROCESS_NAME_DESCRIPTION }),
            optional('tree', 'boolean', { default: 'false', description: 'Also stop the processes it started' }),
            OUTPUT,
          ],
        },
        list: {
          description: 'Running processes as records (Name, Id, WindowTitle, Path, StartTime, MemoryMb).',
          params: [optional('name', 'value', { description: `${PROCESS_NAME_DESCRIPTION}; every process when empty` }), OUTPUT_REQUIRED],
        },
        waitexit: {
          description: 'Waits until the program is no longer running; fails after --timeout.',
          params: [required('name', 'value', { description: PROCESS_NAME_DESCRIPTION }), TIMEOUT(60)],
        },
      },
    },
  },
];

export const COMMAND_DEFINITIONS: Readonly<Record<CommandName, CommandDefinition>> = Object.fromEntries(
  definitions.map((definition) => [definition.name, definition]),
) as Record<CommandName, CommandDefinition>;

export const CLAUSE_DEFINITIONS: Readonly<Record<ClauseName, ClauseDefinition>> = {
  elseif: { name: 'elseif', parent: 'if', params: [], discriminator: CONDITION_DISCRIMINATOR, repeatable: true, required: false },
  else: { name: 'else', parent: 'if', params: [], repeatable: false, required: false },
  catch: {
    name: 'catch',
    parent: 'try',
    params: [
      optional('error', 'identifier', {
        description: 'Variable that receives the error as a record: Message, Type, CommandLine, CommandType, Timestamp (e.g. --error:err, then $err.Message$)',
        primary: true,
      }),
      optional('errormessage', 'identifier', { description: 'Variable that receives only the error message' }),
      optional('errorline', 'identifier', { description: 'Variable that receives only the failing line number' }),
      oneOf('errortype', ['business', 'system'], {
        description: 'Handle only errors of this type; the other type passes on to an outer catch. Every error when empty',
      }),
    ],
    repeatable: false,
    // try needs catch or finally (CommandDefinition.requiresOneClauseOf), not necessarily both.
    required: false,
  },
  finally: { name: 'finally', parent: 'try', params: [], repeatable: false, required: false },
  case: {
    name: 'case',
    parent: 'switch',
    params: [required('value', 'value', { description: 'Runs this section when the switch value equals this, e.g. Approved or 1', primary: true })],
    repeatable: true,
    // switch needs at least one case (CommandDefinition.requiresOneClauseOf).
    required: false,
  },
  default: { name: 'default', parent: 'switch', params: [], repeatable: false, required: false },
};

export function isCommandName(value: string): value is CommandName {
  return (COMMAND_NAMES as readonly string[]).includes(value);
}

export function isClauseName(value: string): value is ClauseName {
  return (CLAUSE_NAMES as readonly string[]).includes(value);
}

/**
 * Params accepted by a command or clause spec for a given discriminator value (common + variant).
 * With no value, an optional discriminator's `whenOmitted` params apply.
 */
export function getSpecParams(spec: ParamSpec, discriminatorValue?: string): readonly ParamDefinition[] {
  const { discriminator } = spec;
  const variant =
    discriminatorValue === undefined
      ? discriminator && !discriminator.required
        ? discriminator.whenOmitted
        : undefined
      : discriminator?.variants[discriminatorValue];
  if (!variant) return spec.params;
  const common = variant.excludes ? spec.params.filter((param) => !variant.excludes!.includes(param.name)) : spec.params;
  return [...common, ...variant.params];
}

export function getCommandParams(name: CommandName, discriminatorValue?: string): readonly ParamDefinition[] {
  return getSpecParams(COMMAND_DEFINITIONS[name], discriminatorValue);
}

export function getClauseParams(name: ClauseName, discriminatorValue?: string): readonly ParamDefinition[] {
  return getSpecParams(CLAUSE_DEFINITIONS[name], discriminatorValue);
}

/** The definition (command or clause) that describes a node's params. */
export function specFor(type: CommandName | ClauseName): ParamSpec {
  return isClauseName(type) ? CLAUSE_DEFINITIONS[type] : COMMAND_DEFINITIONS[type];
}
