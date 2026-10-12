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
} from '@task1/shared';

/** One param as the model should read it: `--name:<kind>` plus required/default/allowed values. */
function describeParam(param: ParamDefinition): string {
  const parts = [`--${param.name}:<${param.kind === 'enum' ? (param.values ?? []).join('|') : param.kind}>`];
  parts.push(param.required ? 'required' : 'optional');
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

function describeSpec(keyword: string, spec: ParamSpec & { description?: string; kind?: CommandDefinition['kind'] }): string[] {
  const lines = [`- ${keyword}${spec.kind === 'block' ? ' (block)' : ''}: ${spec.description ?? ''}`.trimEnd()];
  lines.push(...describeParams(spec.params, '    '));
  const { discriminator } = spec;
  if (discriminator) {
    lines.push(`    --${discriminator.param} selects the variant${discriminator.required ? ' (required)' : ` (optional; omitted = ${discriminator.omittedLabel ?? 'default'})`}:`);
    if (!discriminator.required && discriminator.whenOmitted) {
      lines.push('      (omitted):', ...describeParams(discriminator.whenOmitted.params, '        '));
    }
    for (const [name, variant] of Object.entries(discriminator.variants)) {
      lines.push(`      ${name}${variant.description ? ` - ${variant.description}` : ''}${variant.params.length === 0 ? ' (no extra params)' : ':'}`);
      lines.push(...describeParams(variant.params, '        '));
    }
  }
  if (spec.allowsExtraParams) lines.push('    Also takes --<inputName>:<value> for each input of the called task and --<outputName>To:<variable> for its outputs.');
  return lines;
}

/** Reference of every command, generated from the definitions so it never goes stale. */
export function commandReference(): string {
  const lines: string[] = [];
  // One section per palette group, in palette order.
  for (const category of COMMAND_CATEGORIES) {
    // Commands replaced by others (variable → string, number…) are left out, so the model writes the new ones.
    const members = Object.entries(COMMAND_DEFINITIONS).filter(([, definition]) => definition.category === category && !definition.supersededBy);
    if (members.length === 0) continue;
    lines.push('', `## ${category}`);
    for (const [name, definition] of members) lines.push(...describeSpec(name, definition));
  }
  lines.push('', '## Clauses of block commands');
  for (const [name, clause] of Object.entries(CLAUSE_DEFINITIONS)) lines.push(...describeSpec(name, clause));
  return lines.join('\n').trim();
}

const RULES = `You write automation tasks for the Botream RPA platform in its line-based DSL. Answer with the DSL code only, in one \`\`\`task1 code block, with no explanation.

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
- Use only the commands and params listed below. When a selector, path or value is not known, write a clear placeholder such as "TODO_SELECTOR" and add a comment line saying what to fill in.

# Example
\`\`\`task1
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

/** The system message: DSL rules, an example and the full command reference. */
export function buildSystemPrompt(): string {
  return `${RULES}\n\n# Commands\n${commandReference()}`;
}

/** The user message: the request, plus the current task when the new code is appended to it. */
export function buildUserPrompt(prompt: string, currentCode: string, mode: 'append' | 'replace'): string {
  if (mode === 'append' && currentCode.trim()) {
    return [
      'The task already contains this code:',
      '```task1',
      currentCode.trim(),
      '```',
      'Write only the NEW commands to add at its end (they may use the variables above; do not repeat existing commands or declarations). If new input/output declarations are needed, put them first.',
      '',
      `Request: ${prompt}`,
    ].join('\n');
  }
  return `Write a complete task for this request:\n${prompt}`;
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
Answer with the complete refined code in one \`\`\`task1 block, then a short list of what you changed, one line each starting with "- ".`;

/** The system message for refining a recording: the DSL rules and reference, plus the refining rules. */
export function buildRefineSystemPrompt(): string {
  return `${buildSystemPrompt()}\n\n${REFINE_RULES}`;
}

/** The user message for refining: the goal, the variables the task has, and the recorded commands. */
export function buildRefineUserPrompt(code: string, goal: string | undefined, existingVariables: readonly string[]): string {
  return [
    goal ? `What the recording is for: ${goal}` : null,
    existingVariables.length > 0 ? `The task already has these variables (use them, do not declare them again): ${existingVariables.join(', ')}` : null,
    'The recorded commands:',
    '```task1',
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
