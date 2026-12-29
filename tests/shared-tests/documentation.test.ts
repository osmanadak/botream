import { describe, expect, it } from 'vitest';
import {
  buildTechnicalSummary,
  describeConnectionString,
  flowOutlineText,
  inlineText,
  parseDsl,
  parseInlines,
  parseMarkdown,
  redactParams,
  taskDocumentationDtoSchema,
  technicalSummarySchema,
  type Command,
} from '@botream/shared';

const TASK = `comment --text:"Processes the invoices of the day"
input --name:customer --type:string --default:"ACME" --required:false
input --name:apiPassword --type:string --default:"hunter2"
output --name:total --type:number
set --name:erp --type:window --title:"*ERP*" --path:"C:\\Apps\\erp.exe"
set --name:cred --type:credential --vault:"Finance" --credential:"ERP user"
set --name:dbPassword --type:string --value:"Pa55word!"
step --description:"Log in to the portal"
  browser --action:open --url:"https://portal.example.com" --output:page
  window --action:open --path:"notepad.exe" --output:note
endstep
try
  database --action:connect --provider:sqlserver --connectionstring:"Server=db01;Database=Sales;User Id=sa;Password=S3cr3t!" --session:sales
  database --action:query --session:sales --query:"select 1" --output:rows
catch --error:err
  log --message:"Failed: $err.Message$"
endtry
loop --type:eachfile --folder:"C:\\Invoices" --variable:file
  excel --action:open --file:$file.Path$ --session:wb
  if --type:fileexists --path:"C:\\Done\\$file.Name$"
    continue
  else
    file --action:copy --source:$file.Path$ --destination:"C:\\Done"
  endif
endloop
retry --times:3 --interval:5
  restapi --action:get --url:"https://api.example.com/orders" --headers:"Authorization=Bearer abc123" --output:resp
endretry
runtask --name:"Finance/Send report"
queue --action:add --queue:"Invoices" --data:$file$
mail --action:send --smtp:"smtp.office365.com" --port:587 --vault:"Finance" --credential:"Mail bot" --from:"a@b.com" --to:"c@d.com" --subject:"Hi" --body:"Hello"
ai --action:ask --prompt:"Summarize the invoice" --output:answer
humantask --action:ask --title:"Check invoice" --fields:"Total:number" --output:result
log --message:"Saved" --onerror:continue --errorto:saveError
browser --action:navigate --url:"https://old.example.com" --disabled:true
onerror
  log --message:"Task failed"
endonerror`;

function commands(source: string): Command[] {
  const result = parseDsl(source);
  expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
  return result.commands;
}

describe('technical summary', () => {
  const summary = buildTechnicalSummary(commands(TASK));

  it('matches its schema (the API sends it as it is)', () => {
    expect(technicalSummarySchema.parse(summary)).toEqual(summary);
  });

  it('reads the purpose, inputs, outputs and variables', () => {
    expect(summary.purpose).toEqual({ steps: ['Log in to the portal'], comments: ['Processes the invoices of the day'] });
    expect(summary.inputs).toEqual([
      { name: 'customer', type: 'string', defaultValue: 'ACME', required: false },
      { name: 'apiPassword', type: 'string', defaultValue: '***', required: true },
    ]);
    expect(summary.outputs).toEqual([{ name: 'total', type: 'number' }]);
    const names = summary.variables.map((variable) => variable.name);
    expect(names).toEqual(expect.arrayContaining(['erp', 'cred', 'page', 'note', 'rows', 'err', 'file', 'resp', 'answer', 'result', 'saveError']));
    expect(names).not.toContain('customer');
    expect(names).not.toContain('System');
    expect(summary.variables.find((variable) => variable.name === 'file')).toMatchObject({ type: 'record', source: 'loop' });
    expect(summary.variables.find((variable) => variable.name === 'dbPassword')?.initialValue).toBe('***');
  });

  it('outlines the flow with blocks, clauses and depth', () => {
    const lines = flowOutlineText(summary.flow);
    expect(lines).toContain('step — Log in to the portal');
    expect(lines).toContain('  browser open — Open · https://portal.example.com → page');
    expect(lines.some((line) => line.startsWith('catch'))).toBe(true);
    expect(lines.some((line) => /^ {2}if fileexists — File exists: C:\\Done/.test(line))).toBe(true);
    expect(lines).toContain('  else');
    expect(lines).toContain('    continue');
    expect(lines.at(-3)).toMatch(/^browser navigate .*\(disabled\)$/);
    expect(summary.flow.find((line) => line.keyword === 'onerror')?.kind).toBe('block');
    expect(summary.flowTruncated).toBe(false);
  });

  it('lists what the task works with, without disabled commands', () => {
    expect(summary.applications).toEqual([
      { kind: 'variable', variable: 'erp', title: '*ERP*', path: 'C:\\Apps\\erp.exe' },
      { kind: 'open', variable: 'note', title: null, path: 'notepad.exe' },
    ]);
    expect(summary.urls).toEqual([
      { url: 'https://portal.example.com', command: 'browser' },
      { url: 'https://api.example.com/orders', command: 'restapi' },
    ]);
    expect(summary.paths).toEqual(
      expect.arrayContaining([
        { path: 'C:\\Invoices', kind: 'folder', usedBy: ['loop eachfile'] },
        { path: '$file.Path$', kind: 'file', usedBy: ['excel open', 'file copy'] },
      ]),
    );
    expect(summary.databases).toEqual([{ session: 'sales', provider: 'sqlserver', server: 'db01', database: 'Sales', fromVariable: null }]);
    expect(summary.mailAccounts).toEqual([{ server: 'smtp.office365.com', port: '587', vault: 'Finance', credential: 'Mail bot', actions: ['send'] }]);
    expect(summary.credentials).toEqual([
      { vault: 'Finance', credential: 'ERP user', usedBy: ['set cred'] },
      { vault: 'Finance', credential: 'Mail bot', usedBy: ['mail send'] },
    ]);
    expect(summary.calledTasks).toEqual([{ name: 'Finance/Send report', command: 'runtask' }]);
    expect(summary.queues).toEqual([{ name: 'Invoices', actions: ['add'] }]);
    expect(summary.humanTasks).toEqual([{ title: 'Check invoice', action: 'ask', fields: 'Total:number' }]);
    expect(summary.aiUses).toEqual([{ action: 'ask', summary: 'Summarize the invoice' }]);
    expect(summary.urls.map((url) => url.url)).not.toContain('https://old.example.com');
  });

  it('describes the error handling', () => {
    const kinds = summary.errorHandling.map((entry) => entry.kind);
    expect(kinds).toEqual(expect.arrayContaining(['try', 'retry', 'onerror', 'continue']));
    expect(summary.errorHandling.find((entry) => entry.kind === 'try')?.text).toContain('catch → $err$');
    expect(summary.errorHandling.find((entry) => entry.kind === 'retry')?.text).toContain('up to 3 times');
    expect(summary.errorHandling.find((entry) => entry.kind === 'continue')?.text).toContain('error → $saveError$');
  });

  it('counts commands', () => {
    expect(summary.statistics.disabled).toBe(1);
    expect(summary.statistics.blocks).toBeGreaterThanOrEqual(6);
    expect(summary.statistics.maxDepth).toBe(2);
    expect(summary.statistics.commands).toBe(summary.flow.length);
    expect(summary.statistics.byCategory.reduce((sum, entry) => sum + entry.count, 0)).toBe(summary.statistics.commands - 2); // the clauses catch and else have no category
  });

  it('never contains a secret', () => {
    const text = JSON.stringify(summary);
    for (const secret of ['S3cr3t!', 'Pa55word!', 'hunter2', 'abc123', 'User Id=sa']) expect(text).not.toContain(secret);
  });

  it('works for an empty task', () => {
    const empty = buildTechnicalSummary([]);
    expect(empty.flow).toEqual([]);
    expect(empty.statistics).toEqual({ commands: 0, blocks: 0, disabled: 0, maxDepth: 0, byCategory: [] });
  });

  it('stops the outline of very large tasks', () => {
    const many = Array.from({ length: 2100 }, (_, index): Command => ({ id: `c${index}`, type: 'log', params: { message: `${index}` } }));
    const large = buildTechnicalSummary(many);
    expect(large.flow).toHaveLength(2000);
    expect(large.flowTruncated).toBe(true);
    expect(large.statistics.commands).toBe(2100);
  });
});

describe('secrets and connections', () => {
  it('hides secret params but keeps variable references', () => {
    expect(redactParams({ type: 'pdf', params: { action: 'gettext', file: 'a.pdf', password: 'x1' } }).password).toBe('***');
    expect(redactParams({ type: 'pdf', params: { action: 'gettext', file: 'a.pdf', password: '$pdfPass$' } }).password).toBe('$pdfPass$');
    expect(redactParams({ type: 'set', params: { name: 'token', value: 'abc' } }).value).toBe('***');
    expect(redactParams({ type: 'set', params: { name: 'count', value: '3' } }).value).toBe('3');
  });

  it('reads only the server and database of a connection string', () => {
    expect(describeConnectionString('Data Source=sql01\\PROD;Initial Catalog=Crm;Integrated Security=true')).toEqual({ server: 'sql01\\PROD', database: 'Crm' });
    expect(describeConnectionString('Host=pg;Username=u;Password=p')).toEqual({ server: 'pg', database: null });
    const summary = buildTechnicalSummary(commands('database --action:connect --provider:mysql --connectionstring:$Global.CrmDb$ --session:crm'));
    expect(summary.databases).toEqual([{ session: 'crm', provider: 'mysql', server: null, database: null, fromVariable: '$Global.CrmDb$' }]);
  });
});

describe('documentation DTO', () => {
  it('validates a documentation response', () => {
    const dto = {
      taskId: 1,
      name: 'Fatura İşleme',
      folderPath: 'Finans',
      description: null,
      source: 'published',
      versionNumber: 2,
      currentVersionNumber: 2,
      localModified: false,
      hasLocalCopy: false,
      generatedAt: new Date().toISOString(),
      technicalDescription: '# Amaç',
      developerNotes: '',
      documentationVersion: 1,
      documentationUpdatedBy: 'developer',
      documentationUpdatedAt: new Date().toISOString(),
      canEdit: true,
      aiAvailable: false,
      summary: buildTechnicalSummary([]),
      schedules: [],
      triggers: [],
      versions: [],
      runs: { total: 0, completed: 0, failed: 0, successRate: null, lastRunAt: null, lastStatus: null },
    };
    expect(taskDocumentationDtoSchema.parse(dto)).toEqual(dto);
  });
});

describe('markdown', () => {
  it('reads inline marks', () => {
    expect(parseInlines('Use **bold** and *italic* with `code` here')).toEqual([
      { text: 'Use ' },
      { text: 'bold', bold: true },
      { text: ' and ' },
      { text: 'italic', italic: true },
      { text: ' with ' },
      { text: 'code', code: true },
      { text: ' here' },
    ]);
    expect(parseInlines('file_name_here stays')).toEqual([{ text: 'file_name_here stays' }]);
  });

  it('reads headings, paragraphs, nested lists, code, quotes and rules', () => {
    const blocks = parseMarkdown(
      ['# Amaç', '', 'Faturaları **işler**', 've kaydeder.', '', '- Girdiler', '  - müşteri', '- Çıktılar', '', '1. First', '2. Second', '', '```', 'log --message:x', '```', '', '> Note', '', '---'].join('\n'),
    );
    expect(blocks.map((block) => block.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'code', 'quote', 'rule']);
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, inlines: [{ text: 'Amaç' }] });
    const paragraph = blocks[1];
    if (paragraph?.type !== 'paragraph') throw new Error('expected a paragraph');
    expect(inlineText(paragraph.inlines)).toBe('Faturaları işler ve kaydeder.');
    const bullets = blocks[2]!;
    expect(bullets).toMatchObject({ type: 'list', ordered: false, items: [{ inlines: [{ text: 'Girdiler' }], children: { items: [{ inlines: [{ text: 'müşteri' }] }] } }, { inlines: [{ text: 'Çıktılar' }], children: null }] });
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true, start: 1, items: [{}, {}] });
    expect(blocks[4]).toEqual({ type: 'code', text: 'log --message:x' });
  });

  it('treats HTML as text', () => {
    expect(parseMarkdown('<script>alert(1)</script>')).toEqual([{ type: 'paragraph', inlines: [{ text: '<script>alert(1)</script>' }] }]);
  });
});
