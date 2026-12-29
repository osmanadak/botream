import { describe, expect, it } from 'vitest';
import {
  collectVariables,
  COMMAND_DEFINITIONS,
  flowFeatureNeedingNewAgent,
  mailLoginNeedingNewAgent,
  mailLoopVariable,
  parseDsl,
  serializeDsl,
  summarizeCommand,
  validateCommands,
  withCanonicalLineNumbers,
  withMailLoopsAsRead,
  type Command,
} from '@botream/shared';

const MAIL_LOOP = [
  'loop --type:mail --server:imap.gmail.com --vault:Mail --credential:"Robot mailbox" --folder:Invoices --unread:true --from:bills@ --hasattachments:true --max:20 --markread:true --variable:msg --index:i --measure:true',
  '    mail --action:saveattachments --server:imap.gmail.com --vault:Mail --credential:"Robot mailbox" --folder:Invoices --id:$msg.Id$ --destination:C:\\In',
  '    log --message:"$i$: $msg.Subject$ from $msg.FromName$"',
  'endloop',
].join('\n');

let counter = 0;
const ids = () => `id-${counter++}`;
const errors = (commands: Command[]) => validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error');

describe('loop --type:mail', () => {
  it('parses, validates and serializes back', () => {
    const { commands, diagnostics } = parseDsl(MAIL_LOOP);
    expect(diagnostics).toEqual([]);
    expect(errors(commands)).toEqual([]);
    expect(serializeDsl(commands)).toBe(MAIL_LOOP);
  });

  it('has the mailbox, filters, --max and --markread of mail --action:read, plus --variable and --index', () => {
    const loopParams = COMMAND_DEFINITIONS.loop.discriminator!.variants.mail!.params.map((param) => param.name);
    const readParams = COMMAND_DEFINITIONS.mail.discriminator!.variants.read!.params.map((param) => param.name);
    expect(loopParams.filter((name) => name !== 'variable' && name !== 'index')).toEqual(readParams.filter((name) => name !== 'output'));
    expect(loopParams).toEqual(expect.arrayContaining(['variable', 'index']));
    // The same pickers as the mail command (vault, credential, server suggestions).
    const loopCredential = COMMAND_DEFINITIONS.loop.discriminator!.variants.mail!.params.find((param) => param.name === 'credential');
    expect(loopCredential?.picker).toBe('vaultCredential');
  });

  it('needs the server, the credential and the variable', () => {
    const missing = errors(parseDsl('loop --type:mail\nendloop').commands).map((diagnostic) => diagnostic.param);
    expect(missing).toEqual(expect.arrayContaining(['server', 'credential', 'variable']));
  });

  it('declares the loop variable as a message record and --index as a number', () => {
    const variables = collectVariables(parseDsl(MAIL_LOOP).commands);
    const msg = variables.find((variable) => variable.name === 'msg');
    expect(msg).toMatchObject({ type: 'record', source: 'loop' });
    expect(msg?.fields).toEqual(['Id', 'From', 'FromName', 'To', 'Cc', 'Subject', 'Date', 'Body', 'HtmlBody', 'IsRead', 'Attachments']);
    expect(variables.find((variable) => variable.name === 'i')?.type).toBe('number');
  });

  it('summarizes the folder and the filters', () => {
    const [loop] = parseDsl('loop --type:mail --server:s --credential:c --folder:Bills --from:bills@ --hasattachments:true --max:9 --variable:m\nendloop').commands;
    expect(summarizeCommand(loop!)).toBe('each e-mail in Bills (unread, from contains bills@, with attachments, at most 9)');
    const [indexed] = parseDsl('loop --type:mail --server:s --credential:c --since:2026-01-01 --variable:m --index:i\nendloop').commands;
    expect(summarizeCommand(indexed!)).toBe('each e-mail in INBOX (unread, since 2026-01-01) · #i');
    const [plain] = parseDsl('loop --type:mail --server:s --credential:c --unread:false --variable:m\nendloop').commands;
    expect(summarizeCommand(plain!)).toBe('each e-mail in INBOX');
  });

  it('runs as mail --action:read and loop --type:list, both keeping the id and line of the loop', () => {
    const tree = withCanonicalLineNumbers(parseDsl(`log --message:start\n${MAIL_LOOP}`, { createId: ids }).commands);
    const loop = tree[1]!;
    const hidden = mailLoopVariable(loop);
    expect(hidden).toMatch(/^_botreamMail_[A-Za-z0-9_]+$/);
    const converted = withMailLoopsAsRead(tree);
    expect(converted).toHaveLength(3);
    expect(converted[0]).toEqual(tree[0]);
    expect(converted[1]).toEqual({
      id: loop.id,
      line: 2,
      type: 'mail',
      params: {
        action: 'read',
        server: 'imap.gmail.com',
        vault: 'Mail',
        credential: 'Robot mailbox',
        folder: 'Invoices',
        unread: 'true',
        from: 'bills@',
        hasattachments: 'true',
        max: '20',
        markread: 'true',
        output: hidden,
      },
    });
    expect(converted[2]).toEqual({
      id: loop.id,
      line: 2,
      type: 'loop',
      params: { type: 'list', list: `$${hidden}$`, variable: 'msg', index: 'i', measure: 'true' },
      body: loop.body,
    });
    expect(converted[2]!.body!.map((command) => command.line)).toEqual([3, 4]);
    // What the agent gets is valid (the hidden list is only known at run time).
    expect(errors(converted)).toEqual([]);
    // --index on the list loop still needs an agent with flow blocks.
    expect(flowFeatureNeedingNewAgent(converted)).toBe('loop --index on line 2');
    // The stored tree is left alone.
    expect(tree[1]!.params.type).toBe('mail');
  });

  it('converts mail loops nested in other blocks and in each other, each with its own list', () => {
    const source = [
      'if --condition:true',
      '    loop --type:mail --server:a --credential:c --variable:outer',
      '        loop --type:mail --server:b --credential:c --folder:$outer.Subject$ --variable:inner',
      '            log --message:$inner.Subject$',
      '        endloop',
      '    endloop',
      'else',
      '    loop --type:mail --server:c --credential:c --variable:other',
      '    endloop',
      'endif',
    ].join('\n');
    const tree = withCanonicalLineNumbers(parseDsl(source, { createId: ids }).commands);
    const [block] = withMailLoopsAsRead(tree);
    const [read, outer] = block!.body!;
    expect(read).toMatchObject({ type: 'mail', line: 2, params: { action: 'read', server: 'a' } });
    expect(outer).toMatchObject({ type: 'loop', line: 2, params: { type: 'list', variable: 'outer' } });
    const [innerRead, inner] = outer!.body!;
    expect(innerRead).toMatchObject({ type: 'mail', line: 3, params: { action: 'read', server: 'b', folder: '$outer.Subject$' } });
    expect(inner).toMatchObject({ type: 'loop', line: 3, params: { type: 'list', variable: 'inner' } });
    expect(inner!.body![0]).toMatchObject({ type: 'log', line: 4 });
    expect(innerRead!.params.output).not.toBe(read!.params.output);
    expect(outer!.params.list).toBe(`$${read!.params.output}$`);
    const [otherRead, other] = block!.branches![0]!.body;
    expect(otherRead).toMatchObject({ type: 'mail', line: 8, params: { server: 'c' } });
    expect(other).toMatchObject({ type: 'loop', params: { type: 'list', variable: 'other' }, body: [] });
    expect(JSON.stringify(block)).not.toContain('"params":{"type":"mail"');
  });
});

describe('mail sign-in typed in', () => {
  const tree = (source: string): Command[] => {
    const parsed = parseDsl(source);
    expect(parsed.diagnostics).toEqual([]);
    return parsed.commands;
  };

  it('is named for agents without mail-login, through mail commands and mail loops', () => {
    expect(mailLoginNeedingNewAgent(tree('mail --action:count --server:imap.example.com --vault:Mail --credential:Robot --output:n'))).toBeNull();
    expect(mailLoginNeedingNewAgent(tree('mail --action:count --server:imap.example.com --username:robot@example.com --password:x --output:n'))).toBe(
      'mail --action:count with --username and --password on line 1',
    );
    expect(mailLoginNeedingNewAgent(tree('if --type:boolean --value1:true\n  loop --type:mail --server:imap.example.com --username:robot@example.com --variable:msg\n  endloop\nendif'))).toBe(
      'loop --type:mail with --username and --password on line 2',
    );
  });

  it('hands the typed-in account of a mail loop to the mailbox read', () => {
    const [read] = withMailLoopsAsRead(tree('loop --type:mail --server:imap.example.com --username:robot@example.com --password:x --variable:msg\nendloop'));
    expect(read?.params).toMatchObject({ action: 'read', username: 'robot@example.com', password: 'x' });
  });
});
