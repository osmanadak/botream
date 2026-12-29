import {
  CLAUSE_DEFINITIONS,
  COMMAND_CATEGORIES,
  COMPUTED_VALUE_NOTE,
  COMMAND_DEFINITIONS,
  FORMULA_FUNCTIONS,
  VARIABLE_TYPES,
  type CommandDefinition,
  type ParamDefinition,
  type ParamSpec,
} from '@botream/shared';

/** One param as the model should read it: `--name:<kind>` plus required/default/allowed values (params not marked required are optional). */
function describeParam(param: ParamDefinition): string {
  const parts = [`--${param.name}:<${param.kind === 'enum' ? (param.values ?? []).join('|') : param.kind}>`];
  if (param.required) parts.push('required');
  if (param.default !== undefined) parts.push(`default ${param.default}`);
  if (param.description) parts.push(param.description);
  if (param.literal) parts.push('taken as written (never a formula)');
  return parts.join(', ');
}

/** The formula functions in one line: `upper(text), round(number, digits?), …`. */
const FORMULA_FUNCTION_LIST = FORMULA_FUNCTIONS.map((definition) => definition.signature).join(', ');

function describeParams(params: readonly ParamDefinition[], indent: string): string[] {
  return params.map((param) => `${indent}${describeParam(param)}`);
}

/**
 * Variants of the core commands that belong to another command (a web element, a desktop window,
 * a mailbox…): described only when that command's reference goes along too, otherwise named only.
 */
const VARIANT_NEEDS: Record<string, Record<string, string>> = {
  if: {
    elementexists: 'capture',
    elementnotexists: 'capture',
    desktopelementexists: 'desktop',
    desktopelementnotexists: 'desktop',
    windowexists: 'window',
    windownotexists: 'window',
    imageexists: 'image',
    imagenotexists: 'image',
  },
  loop: { mail: 'mail', excelrows: 'excel', queue: 'queue' },
  wait: {
    element: 'capture',
    elementgone: 'capture',
    pageload: 'browser',
    url: 'browser',
    desktopelement: 'desktop',
    desktopelementgone: 'desktop',
    windowexists: 'window',
    windownotexists: 'window',
    screenchange: 'window',
    image: 'image',
    imagegone: 'image',
  },
};

/** Commands whose reference leaves variants out when only `names` go along. */
export function partialCommands(names: ReadonlySet<string>): Set<string> {
  return new Set(Object.entries(VARIANT_NEEDS).filter(([command, needs]) => names.has(command) && Object.values(needs).some((need) => !names.has(need))).map(([command]) => command));
}

function describeSpec(keyword: string, spec: ParamSpec & { description?: string; kind?: CommandDefinition['kind'] }, keepVariant: (variant: string) => boolean = () => true): string[] {
  const lines = [`- ${keyword}${spec.kind === 'block' ? ' (block)' : ''}: ${spec.description ?? ''}`.trimEnd()];
  lines.push(...describeParams(spec.params, '    '));
  const { discriminator } = spec;
  if (discriminator) {
    lines.push(`    --${discriminator.param} selects the variant${discriminator.required ? ' (required)' : ` (optional; omitted = ${discriminator.omittedLabel ?? 'default'})`}:`);
    if (!discriminator.required && discriminator.whenOmitted) {
      lines.push('      (omitted):', ...describeParams(discriminator.whenOmitted.params, '        '));
    }
    const left: string[] = [];
    for (const [name, variant] of Object.entries(discriminator.variants)) {
      if (!keepVariant(name)) {
        left.push(name);
        continue;
      }
      lines.push(`      ${name}${variant.description ? ` - ${variant.description}` : ''}${variant.params.length === 0 ? ' (no extra params)' : ':'}`);
      lines.push(...describeParams(variant.params, '        '));
    }
    if (left.length > 0) lines.push(`      also ${left.join(', ')} (for the commands they belong to; their params are not listed here)`);
  }
  if (spec.allowsExtraParams) lines.push('    Also takes --<inputName>:<value> for each input of the called task and --<outputName>To:<variable> for its outputs.');
  return lines;
}

/**
 * Reference of the given commands (palette order) with the clauses of their blocks, generated from
 * the definitions so it never goes stale. Variants that belong to commands not among `names` are
 * only named, except for the commands in `full`.
 */
export function commandDetails(names: ReadonlySet<string>, full: ReadonlySet<string> = new Set()): string {
  const lines: string[] = [];
  for (const category of COMMAND_CATEGORIES) {
    const members = Object.entries(COMMAND_DEFINITIONS).filter(([name, definition]) => definition.category === category && !definition.supersededBy && names.has(name));
    if (members.length === 0) continue;
    lines.push('', `## ${category}`);
    for (const [name, definition] of members) {
      const needs = full.has(name) ? undefined : VARIANT_NEEDS[name];
      lines.push(...describeSpec(name, definition, needs ? (variant) => !needs[variant] || names.has(needs[variant]) : undefined));
    }
  }
  const clauses = Object.entries(CLAUSE_DEFINITIONS).filter(([, clause]) => names.has(clause.parent));
  if (clauses.length > 0) {
    lines.push('', '## Clauses of block commands');
    for (const [name, clause] of clauses) {
      // elseif takes the same conditions as if: listing them twice would double the longest entry.
      if (name === 'elseif' && names.has('if')) lines.push('- elseif: Like if, with the same parameters and condition types; inside an if block, before else.');
      else lines.push(...describeSpec(name, clause));
    }
  }
  return lines.join('\n').trim();
}

/** Reference of every command (the documentation and tests use it; requests send only what they need). */
export function commandReference(): string {
  return commandDetails(new Set(Object.keys(COMMAND_DEFINITIONS)));
}

/** Every command in one line: what it does and its variants, so the model knows what exists. */
export function commandIndex(): string {
  const lines: string[] = [];
  for (const category of COMMAND_CATEGORIES) {
    const members = Object.entries(COMMAND_DEFINITIONS).filter(([, definition]) => definition.category === category && !definition.supersededBy);
    if (members.length === 0) continue;
    lines.push(`## ${category}`);
    for (const [name, definition] of members) {
      const summary = /^.*?[.:](?=\s|$)/.exec(definition.description ?? '')?.[0] ?? definition.description ?? '';
      const { discriminator } = definition;
      const variants = discriminator ? ` --${discriminator.param}: ${Object.keys(discriminator.variants).join(', ')}` : '';
      lines.push(`- ${name}${definition.kind === 'block' ? ' (block)' : ''}: ${summary}${variants}`);
    }
  }
  return lines.join('\n');
}

/** Commands nearly every task uses: their full reference always goes with a request. */
const CORE_COMMANDS = ['comment', 'set', 'log', 'input', 'output', 'step', 'if', 'loop', 'try', 'throw', 'break', 'continue', 'delay', 'onerror'];

/**
 * Words of a request (English and Turkish, matched at the start of a word so Turkish endings
 * still match; a trailing $ asks for the whole word) that point at commands beyond the core ones.
 * A command's own name always counts.
 */
const COMMAND_HINTS: Record<string, readonly string[]> = {
  browser: ['web', 'site', 'sayfa', 'page', 'url', 'http', 'www', 'browser', 'tarayıcı', 'chrome', 'edge', 'firefox', 'portal', 'login', 'giriş yap', 'oturum aç'],
  capture: ['web', 'site', 'sayfa', 'page', 'url', 'http', 'www', 'browser', 'tarayıcı', 'chrome', 'edge', 'firefox', 'portal', 'login', 'giriş yap', 'oturum aç', 'element', 'selector', 'xpath'],
  wait: ['bekle', 'wait', 'yüklen', 'load', 'görün', 'appear', 'web', 'site', 'sayfa', 'page', 'browser', 'tarayıcı', 'pencere', 'window', 'uygulama', 'application'],
  window: ['pencere', 'window', 'uygulama', 'application', 'app', 'program', 'masaüstü', 'desktop', 'notepad', 'not defteri', 'erp', 'exe'],
  desktop: ['pencere', 'window', 'uygulama', 'application', 'app', 'program', 'masaüstü', 'desktop', 'notepad', 'not defteri', 'erp', 'exe'],
  sendkeys: ['tuş', 'key', 'klavye', 'keyboard', 'yaz', 'type', 'kısayol', 'shortcut', 'notepad', 'not defteri', 'pencere', 'window'],
  mouse: ['mouse', 'fare', 'koordinat', 'coordinate', 'piksel', 'pixel', 'citrix', 'remote', 'uzak masa'],
  image: ['resim', 'image', 'picture', 'ikon', 'icon', 'logo', 'citrix', 'remote', 'uzak masa'],
  ocr: ['ocr', 'ekrandan oku', 'read the screen', 'citrix', 'taranmış', 'scanned'],
  screenshot: ['ekran görüntüsü', 'screenshot', 'kanıt', 'evidence'],
  clipboard: ['pano', 'clipboard', 'kopyala', 'yapıştır', 'copy', 'paste'],
  string: ['metin', 'text', 'string', 'harf', 'upper', 'lower', 'büyük harf', 'küçük harf', 'replace', 'değiştir', 'split', 'böl', 'trim', 'regex', 'içer', 'contain', 'karakter', 'character', 'birleştir', 'concat'],
  number: ['sayı', 'number', 'topla', 'sum', 'hesapla', 'calculat', 'ortalama', 'average', 'yuvarla', 'round', 'tutar', 'amount', 'toplam', 'total'],
  list: ['liste', 'list', 'dizi', 'array', 'her bir', 'each', 'sırala', 'sort'],
  dictionary: ['sözlük', 'dictionary', 'record', 'anahtar', 'key'],
  datetime: ['tarih', 'date', 'saat', 'time', 'gün', 'day', 'hafta', 'week', 'ay ', 'month', 'yıl', 'year', 'dün', 'yesterday', 'bugün', 'today', 'yarın', 'tomorrow'],
  datatable: ['tablo', 'table', 'satır', 'row', 'sütun', 'column', 'excel', 'csv', 'sql', 'veritaban', 'database'],
  excel: ['excel', 'xlsx', 'xls', 'çalışma kitab', 'workbook', 'sheet', 'hücre', 'cell'],
  xml: ['xml'],
  json: ['json', 'api', 'rest', 'servis', 'service'],
  csv: ['csv'],
  pdf: ['pdf'],
  document: ['fatura', 'invoice', 'belge', 'document', 'taranmış', 'scanned', 'makbuz', 'receipt', 'irsaliye', 'fiş'],
  javascript: ['javascript', 'script', 'js'],
  database: ['veritaban', 'database', 'sql', 'sorgu', 'query', 'oracle', 'mysql', 'postgre'],
  mail: ['mail', 'e-posta', 'eposta', 'email', 'outlook', 'gmail', 'smtp', 'imap', 'ek$', 'eki', 'ekler', 'attachment', 'gelen kutu', 'inbox'],
  restapi: ['api', 'rest', 'http', 'endpoint', 'webhook', 'servis', 'service', 'json'],
  ai: ['ai$', 'yapay zeka', 'gpt', 'sınıflandır', 'classify', 'özetle', 'summari', 'extract', 'çıkar', 'anla', 'understand'],
  file: ['dosya', 'file', 'kopyala', 'copy', 'taşı', 'move', 'sil', 'delete', 'rename', 'yeniden adlandır', 'txt'],
  folder: ['klasör', 'folder', 'dizin', 'directory'],
  zip: ['zip', 'sıkıştır', 'compress', 'arşiv', 'archive'],
  run: ['çalıştır', 'run', 'başlat', 'start', 'exe', 'bat', 'cmd', 'powershell', 'komut satırı', 'command line'],
  process: ['process', 'işlem', 'süreç', 'kapat', 'kill', 'çalışıyor mu', 'running'],
  runtask: ['görev', 'task', 'alt görev', 'subtask'],
  stoptask: ['durdur', 'stop'],
  pausetask: ['duraklat', 'pause'],
  resumetask: ['devam ettir', 'resume'],
  queue: ['kuyruk', 'queue', 'iş öğe', 'work item'],
  humantask: ['onay', 'approv', 'inbox', 'insan', 'human', 'kontrol etsin', 'review'],
  messagebox: ['mesaj kutu', 'message box', 'messagebox', 'uyarı göster', 'popup', 'dialog'],
  prompt: ['sor$', 'sorsun', 'sorar', 'ask', 'kullanıcıdan', 'from the user', 'girdi iste'],
  logtofile: ['log dosya', 'log file', 'dosyaya yaz', 'write to a file'],
  switch: ['switch', 'case', 'durumuna göre'],
  retry: ['tekrar dene', 'yeniden dene', 'retry', 'birkaç kez', 'several times'],
  sap: ['sap$'],
};

/** Commands used in DSL code (the first word of each line). */
export function commandsIn(code: string): Set<string> {
  const names = new Set<string>();
  for (const line of code.split('\n')) {
    const word = /^\s*([a-z]+)\b/.exec(line)?.[1];
    if (word && word in COMMAND_DEFINITIONS) names.add(word);
  }
  return names;
}

function mentions(text: string, hint: string): boolean {
  const whole = hint.endsWith('$');
  const word = (whole ? hint.slice(0, -1) : hint).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\d])${word}${whole ? '(?![\\p{L}\\d])' : ''}`, 'iu').test(text);
}

/** The commands a request most likely needs: the core ones, those its words point at, and those its code uses. */
export function selectCommands(texts: readonly (string | undefined)[], code = ''): Set<string> {
  // Both lower cases: Turkish turns "AI" into "aı", English leaves "İ" with a dot of its own.
  const raw = texts.filter(Boolean).join('\n');
  const text = `${raw.toLowerCase()}\n${raw.toLocaleLowerCase('tr')}`;
  const names = new Set([...CORE_COMMANDS, ...commandsIn(code)]);
  for (const [name, definition] of Object.entries(COMMAND_DEFINITIONS)) {
    if (definition.supersededBy) continue;
    // Short names (ai, sap, run, set…) only as whole words: "ait" is no request for the ai command.
    if (mentions(text, name.length <= 3 ? `${name}$` : name) || (COMMAND_HINTS[name] ?? []).some((hint) => mentions(text, hint))) names.add(name);
  }
  return names;
}

/** The reference of the selected commands, as it opens a user message (params are optional unless marked required). */
export function referenceSection(names: ReadonlySet<string>, heading = 'Reference of the commands for this request', full: ReadonlySet<string> = new Set()): string {
  return `# ${heading} (params are optional unless marked required)\n${commandDetails(names, full)}`;
}

const RULES = `You write automation tasks for the Botream RPA platform in its line-based DSL. Answer with the DSL code only, in one \`\`\`botream code block, with no explanation.

# Syntax
- One command per line: \`command --param:value --other:value\`. Parameter names are lowercase.
- Quote values that contain spaces: \`--message:"Order saved"\`. Inside quotes, escape with a backtick: \`" is a quote, \`n a new line, \`\` a backtick.
- Variables are referenced between dollar signs: \`$orderId$\`, record fields with \`$row.Email$\`, list items with \`$items[0]$\`. Always close the reference with a second $. Values may mix text and variables: \`--message:"Total: $total$"\`.
- Typed initial values: number \`42\`, boolean \`true\`, datetime \`now\` or \`2026-09-30 14:30:00\`, list \`["a","b"]\`, dictionary/record \`{"name":"Ali"}\`, datatable \`{"columns":["Name","Age"],"rows":[["Ali",30]]}\`. Write JSON values unquoted, e.g. \`--value:["a", "b"]\`.
- Params of kind <identifier> take a bare variable name without $ (e.g. --output:result, --variable:i, set --name:total).
- Params of kind <variable> take a $reference$ (e.g. --list:$items$, --window:$window1$, --browser:$page$).
- Conditions (kind <expression>): \`$count$ > 5\`, \`$status$ = "ok" and $retry$ < 3\`; quote the whole condition when it has spaces: \`--condition:"$count$ > 5"\`.
- Block commands open and close explicitly: step ... endstep, if ... elseif ... else ... endif, loop ... endloop, try ... catch ... finally ... endtry (catch, finally or both; finally always runs, e.g. to close a browser). Indent block bodies with 4 spaces.
- \`throw --message:"..."\` raises an error (the nearest catch handles it, otherwise the task fails); inside catch a bare \`throw\` passes the caught error on.
- A catch names the variable that receives the error: \`catch --error:err\`, then \`$err.Message$\`, \`$err.CommandLine$\`, \`$err.Type$\`. There is no built-in error variable.
- For a task that must clean up or report when it fails, add one task error handler at the end of the task, on the main level: \`onerror --error:err\` ... \`endonerror\` (it runs only when an error no catch handled is about to fail the task; then the run fails, or ends as completed with \`--then:complete\`). A single command whose failure does not matter gets \`--onerror:continue\` (optionally \`--errorto:err\`) instead of a try block; never on block commands.
- Every task has the built-in \`$System$\` (never declare it): \`$System.Date$\`, \`$System.Year$\`, \`$System.Month$\`, \`$System.Day$\`, \`$System.Hour$\`, \`$System.Machine$\`, \`$System.UserName$\`, \`$System.Clipboard$\`, \`$System.TempFolder$\`, \`$System.DesktopFolder$\`, \`$System.TaskName$\`, \`$System.NewLine$\` and more.
- Small calculations go right into the value as a formula (like Excel): a value that starts with = is calculated when the command runs, e.g. \`set --name:gross --type:number --value:=$net$ * 1.2\`, \`log --message:="Order " & $id$ & " is ready"\`, \`--value:=round($total$ * 0.18, 2)\`, \`--value:=if($amount$ > 1000, "Large", "Small")\`, \`--value:=upper(trim($name$))\`. Prefer a formula over a separate string/number/datetime command for one small calculation. In formulas text goes in double quotes, & joins text, numbers use a dot (1.5), and + - * / % ( ) = != < > <= >= and or not work; write the formula unquoted (no quotes around the whole value). Functions: ${FORMULA_FUNCTION_LIST}. Formulas are not used in --condition (it has its own syntax), in variable-name params, choices or code. Text that must start with = is written with an apostrophe first: \`'=== done ===\`.
- Values that depend on the day the task runs are computed when it runs, never written as a fixed date: e.g. "2 days ago" as a formula \`--value:=format(adddays(today(), -2), "dd.MM.yyyy")\` (or \`set --name:day --type:datetime --value:=adddays(today(), -2)\`, then \`$day$\`).
- Settings shared by all tasks (folders, addresses, limits) are global values, read as \`$Global.Name$\` (e.g. \`$Global.InvoiceFolder$\`); never declare Global.
- Group the task into steps: \`step --description:"Log in"\` ... \`endstep\` (a step does nothing itself; its commands run in order). Use one step per logical phase.
- Comments are the \`comment --text:"..."\` command; there is no # or // comment syntax.
- \`input\` and \`output\` declarations come first, before any other command except comments.
- Declare variables with \`set --name:x --type:<${VARIABLE_TYPES.join('|')}> --value:...\` before using them; \`set --name:x --value:...\` (no --type) re-assigns.
- Web pages: \`browser --action:open --url:... --output:page\`, then web commands (capture, wait) target it with --browser:$page$.
- Desktop apps: \`window --action:open --path:notepad.exe --output:app\` (or attach, or a \`set --type:window\` variable), then desktop, sendkeys and window commands target it with --window:$app$.
- Excel, XML and databases use a named session: \`excel --action:open --path:... --session:Book\`, later \`--session:Book\`.
- Unstructured input (an email body, a PDF, a scanned picture) is read with the \`ai\` command: \`ai --action:extract --file:$pdfPath$ --fields:"InvoiceNo, Date:date, Total:number" --output:invoice\` (then \`$invoice.Total$\`), \`ai --action:classify --input:$mail.Body$ --categories:"Invoice, Complaint, Other" --output:kind\` (then \`$kind.Label$\`), \`ai --action:ask --prompt:"..." --input:$text$ --output:answer\`.
- Use only the commands of the index below, with the params of their reference. The full reference of the commands a request most likely needs comes with the request; a command without one there may still be used when it is the right one (its params are checked, and you get its reference if they are wrong). When a selector, path or value is not known, write a clear placeholder such as "TODO_SELECTOR" and add a comment line saying what to fill in.

# Example
\`\`\`botream
input --name:customerName --type:string
output --name:orderCount --type:number
step --description:"Open the shop and search for the customer"
    browser --action:open --url:"https://shop.example.com" --output:shop
    capture --browser:$shop$ --action:settext --dompath:"#search" --value:$customerName$
    capture --browser:$shop$ --action:click --dompath:"//button[@type='submit']"
    wait --browser:$shop$ --type:element --dompath:".results"
endstep
step --description:"Count the orders"
    set --name:orderCount --type:number --value:0
    loop --type:range --from:1 --to:5 --variable:i
        try
            capture --browser:$shop$ --action:gettext --dompath:"(//div[@class='order'])[$i$]" --output:orderText
            log --message:"Order $i$: $orderText$"
            number --action:increment --name:orderCount --by:1
        catch --error:err
            log --message:"No more orders: $err.Message$" --level:warning
            break
        endtry
    endloop
endstep
browser --browser:$shop$ --action:close
\`\`\``;

/**
 * The system message: DSL rules, an example and the index of every command. It is the same for
 * every request, so providers that cache a repeated start of the prompt (OpenAI) bill it at the
 * cached rate; the full reference of the commands a request needs goes in the user message.
 */
export function buildSystemPrompt(): string {
  return `${RULES}\n\n# Command index\n${commandIndex()}`;
}

/** The user message: the reference of the `commands`, the request, and the current task when the new code is appended to it. */
export function buildUserPrompt(prompt: string, currentCode: string, mode: 'append' | 'replace', commands: ReadonlySet<string> = selectCommands([prompt], currentCode)): string {
  const reference = referenceSection(commands);
  if (mode === 'append' && currentCode.trim()) {
    return [
      reference,
      '',
      'The task already contains this code:',
      '```botream',
      currentCode.trim(),
      '```',
      'Write only the NEW commands to add at its end (they may use the variables above; do not repeat existing commands or declarations). If new input/output declarations are needed, put them first.',
      '',
      `Request: ${prompt}`,
    ].join('\n');
  }
  return `${reference}\n\nWrite a complete task for this request:\n${prompt}`;
}

/** What refining a recording may and may not do (added to the system prompt). */
const REFINE_RULES = `# Refining a recording
You get the commands a recorder produced while a person worked in a browser or a Windows program. Turn them into a clean, reusable task:
- Remove noise: repeated clicks on the same element, clicks that only focus a field right before text is typed into it, scrolling that no later step needs, steps undone right after.
- Group the commands into steps (step --description:"..." ... endstep), one per phase, with short descriptive names.
- Replace values the person typed or chose that will differ per run (names, numbers, dates, search terms) with variables: an input (input --name:customerName --type:string --default:"<the recorded value>") for what the caller provides, or set for working values. Keep fixed values (URLs, menu choices) literal.
- A comment "${COMPUTED_VALUE_NOTE} <rule> (recorded: <value>)" before a command means that command's value must be computed every time the task runs, never typed as the recorded literal. Write the commands that compute it right before the command, use the variable in it, and drop the comment. Dates relative to today:
    --value:=format(adddays(today(), -2), "dd.MM.yyyy")
  right in the command (a formula; use the format the rule names, e.g. yyyy-MM-dd for type=date fields; addmonths, addyears, year, month, day for other rules), or computed into a variable first when several commands need it. Do the same when the goal itself describes a value relative to today ("2 days ago", "this month"), even without such a comment.
- Keep --frame exactly as recorded: the element is inside that iframe; a wait for such an element takes the same --frame.
- When the same sequence of commands repeats with different values, write it once inside a loop over a list input (input --type:list --default:[...the recorded values...]; loop --type:list --list:$items$ --variable:item).
- After a click that opens a new page or dialog, add a wait for the element the next step uses (wait --browser:$page$ --type:element --dompath:<that step's exact dompath>) or for the page load.
- Comments about passwords: replace the password step with the credential the task should use: declare set --name:login --type:credential --vault:"TODO_VAULT" --credential:"TODO_CREDENTIAL" once and type $login.Username$ / $login.Password$ into the fields. Do the same when $login.Username$ or $login.Password$ is already used but login is not declared.
- NEVER change how an element is found: copy --dompath, --properties, --by, --target exactly as recorded (character by character), and keep --browser and --window variables. Use only elements that appear in the recording.
- Keep the order of what the person did; the task must still do the same thing.
Answer with the complete refined code in one \`\`\`botream block, then a short list of what you changed, one line each starting with "- ".`;

/** The system message for refining a recording: the DSL rules and command index, plus the refining rules. */
export function buildRefineSystemPrompt(): string {
  return `${buildSystemPrompt()}\n\n${REFINE_RULES}`;
}

/** The user message for refining: the reference of the `commands`, the goal, the variables the task has, and the recorded commands. */
export function buildRefineUserPrompt(
  code: string,
  goal: string | undefined,
  existingVariables: readonly string[],
  commands: ReadonlySet<string> = selectCommands([goal], code),
): string {
  return [
    referenceSection(commands),
    '',
    goal ? `What the recording is for: ${goal}` : null,
    existingVariables.length > 0 ? `The task already has these variables (use them, do not declare them again): ${existingVariables.join(', ')}` : null,
    'The recorded commands:',
    '```botream',
    code.trim(),
    '```',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** The "- " lines after the code block (what the model says it changed), at most 20. */
export function extractChanges(answer: string): string[] {
  const text = answer.replace(/\r\n/g, '\n');
  const opening = /```[A-Za-z0-9_-]*[ \t]*\n/.exec(text);
  const end = opening ? text.indexOf('```', opening.index + opening[0].length) : -1;
  const after = end === -1 ? '' : text.slice(end + 3);
  return after
    .split('\n')
    .map((line) => /^\s*[-*•]\s+(.+)$/.exec(line)?.[1]?.trim())
    .filter((line): line is string => Boolean(line))
    .slice(0, 20);
}
/**
 * The DSL inside the first fenced code block, or the whole answer when there is none. A block
 * that was never closed (the answer was cut off at the token limit) runs to the end.
 */
export function extractCode(answer: string): string {
  const text = answer.replace(/\r\n/g, '\n');
  const opening = /```[A-Za-z0-9_-]*[ \t]*\n/.exec(text);
  let code = text;
  if (opening) {
    const start = opening.index + opening[0].length;
    const end = text.indexOf('```', start);
    code = end === -1 ? text.slice(start) : text.slice(start, end);
  }
  // Models sometimes add a reasoning preamble outside the block; inside it only DSL remains.
  return code.replace(/^\s*\n/, '').trimEnd();
}
