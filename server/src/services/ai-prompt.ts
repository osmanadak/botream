import {
  CLAUSE_DEFINITIONS,
  COMMAND_CATEGORIES,
  COMMAND_DEFINITIONS,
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
  return parts.join(', ');
}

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
    const members = Object.entries(COMMAND_DEFINITIONS).filter(([, definition]) => definition.category === category);
    if (members.length === 0) continue;
    lines.push('', `## ${category}`);
    for (const [name, definition] of members) lines.push(...describeSpec(name, definition));
  }
  lines.push('', '## Clauses of block commands');
  for (const [name, clause] of Object.entries(CLAUSE_DEFINITIONS)) lines.push(...describeSpec(name, clause));
  return lines.join('\n').trim();
}

const RULES = `You write automation tasks for the Robira RPA platform in its line-based DSL. Answer with the DSL code only, in one \`\`\`task1 code block, with no explanation.

# Syntax
- One command per line: \`command --param:value --other:value\`. Parameter names are lowercase.
- Quote values that contain spaces: \`--message:"Order saved"\`. Inside quotes, escape with a backtick: \`" is a quote, \`n a new line, \`\` a backtick.
- Variables are referenced between dollar signs: \`$orderId$\`, record fields with \`$row.Email$\`, list items with \`$items[0]$\`. Always close the reference with a second $. Values may mix text and variables: \`--message:"Total: $total$"\`.
- Typed initial values: number \`42\`, boolean \`true\`, datetime \`now\` or \`2026-09-30 14:30:00\`, list \`["a","b"]\`, dictionary/record \`{"name":"Ali"}\`, datatable \`{"columns":["Name","Age"],"rows":[["Ali",30]]}\`. Write JSON values unquoted, e.g. \`--value:["a", "b"]\`.
- Params of kind <identifier> take a bare variable name without $ (e.g. --output:result, --variable:i, set --name:total).
- Params of kind <variable> take a $reference$ (e.g. --list:$items$, --window:$window1$, --browser:$page$).
- Conditions (kind <expression>): \`$count$ > 5\`, \`$status$ = "ok" and $retry$ < 3\`; quote the whole condition when it has spaces: \`--condition:"$count$ > 5"\`.
- Block commands open and close explicitly: step ... endstep, if ... elseif ... else ... endif, loop ... endloop, try ... catch ... finally ... endtry (catch, finally or both; finally always runs, e.g. to close a browser). Indent block bodies with 4 spaces.
- \`throw --message:"..."\` raises an error (the nearest catch gets it in \`$error.Message$\`, otherwise the task fails); inside catch a bare \`throw\` passes the caught error on.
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
            variable --action:increment --name:orderCount --by:1
        catch
            log --message:"No more orders: $error.Message$" --level:warning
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
