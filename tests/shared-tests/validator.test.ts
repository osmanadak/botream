import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  COMMAND_NAMES,
  COMMAND_CATEGORIES,
  commandListSchema,
  parseDsl,
  upgradeStoredCommands,
  validateCommands,
  type Command,
} from '@botream/shared';
import { analyze, codes } from './helpers.js';

describe('params', () => {
  it('reports missing required params', () => {
    const diagnostics = analyze('log --level:info');
    expect(diagnostics).toMatchObject([{ code: 'missing-param', message: 'Missing required parameter --message', line: 1 }]);
  });

  it('reports unknown params with a suggestion and points at the param', () => {
    const diagnostics = analyze('log --mesage:hi');
    expect(codes(diagnostics).sort()).toEqual(['missing-param', 'unknown-param']);
    const diagnostic = diagnostics.find((d) => d.code === 'unknown-param');
    expect(diagnostic).toMatchObject({ code: 'unknown-param', param: 'mesage', column: 5 });
    expect(diagnostic?.message).toContain("Did you mean 'message'?");
  });

  it('validates the discriminator value with a suggestion', () => {
    const [diagnostic] = analyze('browser --action:opne');
    expect(diagnostic?.code).toBe('invalid-value');
    expect(diagnostic?.message).toContain("Did you mean 'open'?");
  });

  it('requires the discriminator when mandatory', () => {
    expect(codes(analyze('capture --dompath:"//a"'))).toEqual(['missing-param']);
  });

  it('allows set without --type (re-assignment)', () => {
    expect(analyze('set --name:counter --value:5')).toEqual([]);
  });

  it('checks params per variant', () => {
    expect(codes(analyze('capture --action:type --dompath:"//input"'))).toEqual(['missing-param']);
    expect(codes(analyze('capture --action:click --dompath:"//a" --value:x'))).toEqual(['unknown-param']);
    expect(codes(analyze('set --name:w --type:window --vault:x'))).toEqual(['unknown-param']);
  });

  it.each([
    ['delay --seconds:abc', 'expected a number'],
    ['delay --seconds:$wait$', null],
    ['delay --seconds:-1.5', null],
    ['browser --action:open --headless:yes', 'expected true, false'],
    ['log --message:x --level:verbose', 'expected one of: debug, info, warning, error'],
    ['messagebox --title:a --message:b --output:$choice$', "without '$'"],
    ['messagebox --title:a --message:b --output:1abc', 'not a valid variable name'],
    ['window --action:close --window:notepadWin', "did you mean '$notepadWin$'"],
    ['loop --type:list --list:$data.Items[0]$ --variable:x\nendloop', null],
    ['if --condition:\nendif', 'must not be empty'],
    ['variable --action:regexreplace --name:s --pattern:x --replacement:""', null],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) {
      expect(diagnostics).toEqual([]);
    } else {
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.message).toContain(expected);
    }
  });

  it.each([
    ['wait --type:fileexists --path:"C:\\In\\*.xlsx" --timeout:60', null],
    ['wait --type:foldernotexists --path:C:\\Temp\\job --output:gone', null],
    ['wait --type:windownotexists --window:$erp$', null],
    ['wait --type:screenchange', null],
    ['wait --type:screenchange --window:$erp$ --until:stable --stablefor:3 --x:0 --y:40 --width:800 --height:500 --tolerance:1', null],
    ['wait --type:screenchange --until:soon', 'expected one of: change, stable'],
    ['wait --type:desktopelementgone --window:$erp$ --by:name --target:Loading', null],
    ['wait --type:desktopelement --window:$erp$ --target:Save', 'Missing required parameter --by'],
    ['wait --type:elementgone --browser:$web$ --dompath:".spinner"', null],
    ['wait --type:pageload --browser:$web$', null],
    ['wait --type:fileexists --path:a.txt --browser:$web$', 'Unknown parameter'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['restapi --action:get --url:https://api.example.com/orders --query:"page=1,search=$term$" --output:response', null],
    ['json --action:getvalue --source:$response.Json$ --path:"data.items[0].name" --output:name', null],
    ['json --action:getvalue --source:$response.Json$ --path:data.total --default:0 --output:total', null],
    ['json --action:setvalue --name:request --path:customer.id --value:42 --valuetype:number', null],
    ['json --action:setvalue --name:request --path:x --value:1 --valuetype:decimal', 'expected one of: auto, string, number, boolean, json'],
    ['json --action:todatatable --source:$response.Json$ --path:data.items --output:rows', null],
    ['json --action:count --source:$response.Json$ --output:n', null],
    ['json --action:stringify --source:$request$ --indent:true --output:body', null],
    ['json --action:getvalue --source:$response.Json$ --output:x', 'Missing required parameter --path'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['pdf --action:gettext --file:C:\\Invoices\\a.pdf --output:text', null],
    ['pdf --action:gettext --file:$file.Path$ --pages:1-3,5 --password:$pw$ --output:text', null],
    ['pdf --action:getpagecount --file:a.pdf --output:count', null],
    ['pdf --action:getinfo --file:a.pdf --output:info', null],
    ['pdf --action:merge --files:$files$ --destination:C:\\Out\\all.pdf', null],
    ['pdf --action:merge --files:"a.pdf, b.pdf" --destination:all.pdf', null],
    ['pdf --action:extractpages --file:a.pdf --pages:2- --destination:rest.pdf', null],
    ['pdf --action:split --file:a.pdf --folder:C:\\Out\\pages --output:created', null],
    ['pdf --action:gettext --file:a.pdf', 'Missing required parameter --output'],
    ['pdf --action:extractpages --file:a.pdf --destination:b.pdf', 'Missing required parameter --pages'],
    ['pdf --action:rotate --file:a.pdf', 'rotate'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['stoptask', null],
    ['stoptask --message:"Nothing to do" --scope:task', null],
    ['stoptask --scope:all', 'expected one of: run, task'],
    ['stoptask --name:Finance/Import --output:stopped', null],
    ['pausetask --message:"Check the invoice" --timeout:300', null],
    ['pausetask --timeout:soon', 'expected a number'],
    ['resumetask --name:Import --output:resumed', null],
    ['resumetask', 'Missing required parameter --name'],
    ['image --action:click --image:4f1d2c3b-aaaa-4bbb-8ccc-123456789abc --window:$erp$ --offsetx:-10', null],
    ['image --action:find --image:C:\\Pictures\\save.png --similarity:85 --timeout:20 --output:pos', null],
    ['image --action:find --image:x.png', 'Missing required parameter --output'],
    ['image --action:waitvanish --image:spinner.png --timeout:60', null],
    ['image --action:clik --image:x.png', "Did you mean 'click'?"],
    ['sap --action:logon --connection:"PRD - Production" --client:100 --credential:$sapUser$ --multiplelogon:endothers', null],
    ['sap --action:settext --id:wnd[0]/usr/ctxtVBAK-AUART --value:OR --session:Second', null],
    ['sap --action:sendkey --key:F8', null],
    ['sap --action:gettable --id:wnd[0]/usr/cntlGRID1/shellcont/shell --maxrows:500 --output:rows', null],
    ['sap --action:settext --value:x', 'Missing required parameter --id'],
    ['sap --action:logon --connection:PRD --client:100 --credential:$u$ --multiplelogon:maybe', 'expected one of: continue, endothers, fail'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it('reads the old action name type as settext', () => {
    const parsed = parseDsl('capture --action:type --dompath:"#name" --value:Ali\nstep --description:s\n    desktop --action:TYPE --window:$w$ --by:name --target:Edit --value:x\nendstep');
    expect(parsed.commands[0]!.params.action).toBe('settext');
    expect(parsed.commands[1]!.body![0]!.params.action).toBe('settext');
    expect(analyze('capture --action:settext --dompath:"#name" --value:Ali')).toEqual([]);
    expect(analyze('capture --action:type --dompath:"#name" --value:Ali')).toEqual([]);
    expect(upgradeStoredCommands([{ id: 'a', type: 'capture', params: { action: 'type', dompath: '#x', value: '$v' } }], 1)[0]!.params).toEqual({ action: 'settext', dompath: '#x', value: '$v$' });
    expect(upgradeStoredCommands([{ id: 'a', type: 'capture', params: { action: 'type', dompath: '#x' } }], 3)[0]!.params.action).toBe('type');
  });

  it('gives catch sections of older tasks that use $error$ a declared --error:error', () => {
    const older = parseDsl(['try', '    log --message:x', 'catch', '    log --message:$error.Message$', 'endtry', 'try', '    log --message:y', 'catch --error:e2', 'endtry'].join('\n')).commands;
    const upgraded = upgradeStoredCommands(older, 3);
    expect(upgraded[0]!.branches![0]!.params).toEqual({ error: 'error' });
    expect(upgraded[1]!.branches![0]!.params).toEqual({ error: 'e2' });
    // Without $error$ (or with a variable of the user named error) nothing changes.
    const unused = parseDsl(['try', '    log --message:x', 'catch', 'endtry'].join('\n')).commands;
    expect(upgradeStoredCommands(unused, 3)[0]!.branches![0]!.params).toEqual({});
    const own = parseDsl(['set --name:error --type:string --value:x', 'try', '    log --message:$error$', 'catch', 'endtry'].join('\n')).commands;
    expect(upgradeStoredCommands(own, 3)[1]!.branches![0]!.params).toEqual({});
    expect(upgradeStoredCommands(older, 4)[0]!.branches![0]!.params).toEqual({});
  });

  it('keeps the name System for the built-in system variable', () => {
    expect(analyze('set --name:System --type:string --value:x')[0]?.message).toContain('$System$ is a built-in variable (system values)');
    expect(analyze('loop --type:list --list:$a$ --variable:global\nendloop')[0]?.message).toContain('$Global$ is a built-in variable (global values)');
    expect(analyze('log --message:"$Global.InvoiceFolder$"')).toEqual([]);
    expect(analyze('log --message:"$System.Machine$ $System.Date$"')).toEqual([]);
  });

  it('warns when --browser names a variable no browser open fills', () => {
    const warning = analyze('set --name:page --type:browser\nbrowser --action:open --url:https://example.com\ncapture --browser:$page$ --action:click --dompath:"#go"');
    expect(warning).toEqual([expect.objectContaining({ severity: 'warning', code: 'browser-not-opened', commandId: expect.any(String) })]);
    expect(warning[0]!.message).toContain('no browser --action:open has --output:page');

    const fine = analyze('browser --action:open --url:https://example.com --output:page\ncapture --browser:$page$ --action:click --dompath:"#go"\nbrowser --browser:$page$ --action:close');
    expect(fine).toEqual([]);
    // An open inside a block counts too, and unknown variables are not this check's business.
    expect(analyze('step --description:a\n    browser --action:open --output:Shop\nendstep\ncapture --browser:$shop$ --action:click --dompath:"#go"')).toEqual([]);
  });

  it.each([
    ['screenshot --file:C:\\Shots\\error.png', null],
    ['screenshot --file:shot.jpg --window:$erp$ --x:10 --y:20 --width:300 --height:200 --output:saved', null],
    ['screenshot --window:$erp$', 'Missing required parameter --file'],
    ['browser --action:newtab --url:https://example.com', null],
    ['browser --browser:$page$ --action:switchtab --title:*Invoice* --timeout:10', null],
    ['browser --action:switchtab --url:*orders/new*', null],
    ['browser --action:closetab', null],
    ['browser --action:gettabs --output:tabs', null],
    ['browser --action:ondialog --accept:false', null],
    ['browser --action:ondialog --text:"duplicate order"', null],
    ['browser --action:getlastdialog --output:message', null],
    ['browser --action:setcookie --name:session --value:$token$ --domain:example.com', null],
    ['browser --action:getcookies --output:cookies', null],
    ['browser --action:clearcookies', null],
    ['browser --action:setcookie --name:session', 'Missing required parameter --value'],
    ['capture --action:click --frame:#payment --dompath:"#pay"', null],
    ['capture --action:gettext --frame:"#outer >> #inner" --dompath:h1 --output:title', null],
    ['capture --action:upload --dompath:"input[type=file]" --file:"C:\\a.pdf, C:\\b.pdf"', null],
    ['capture --action:download --dompath:"#export" --path:C:\\Downloads --output:file', null],
    ['capture --action:upload --dompath:"#file"', 'Missing required parameter --file'],
    ['wait --type:element --frame:#payment --dompath:"#pay"', null],
    ['restapi --action:get --url:https://example.com/report.pdf --saveto:C:\\Downloads\\report.pdf --output:response', null],
    ['variable --action:between --name:text --start:"[" --end:"]" --output:code', null],
    ['variable --action:between --name:text --start:"Total: " --output:total', null],
    ['variable --action:base64encode --name:text --output:encoded', null],
    ['variable --action:urldecode --name:text', null],
    ['variable --action:hash --name:text --algorithm:md5 --output:digest', null],
    ['variable --action:hash --name:text --algorithm:crc32', 'expected one of: md5, sha1, sha256, sha512'],
    ['excel --action:writeformula --session:Book --row:10 --col:C --formula:"=SUM(C2:C9)"', null],
    ['excel --action:find --session:Book --value:$orderNo$ --col:A --output:cells', null],
    ['excel --action:find --session:Book --value:x --match:fuzzy --output:cells', 'expected one of: exact, contains'],
    ['excel --action:writeformula --session:Book --row:1 --col:A', 'Missing required parameter --formula'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['prompt --message:"Order number?" --output:orderNo', null],
    ['prompt --title:Unit --message:"Which unit?" --type:choice --options:"kg, lt" --default:kg --output:unit', null],
    ['prompt --message:"Which?" --type:colour --output:x', 'expected one of: text, password, number, choice, file, folder'],
    ['prompt --message:"Name?"', 'Missing required parameter --output'],
    ['mouse --action:click --x:100 --y:50', null],
    ['mouse --action:rightclick', null],
    ['mouse --action:drag --window:$erp$ --x:10 --y:20 --tox:200 --toy:20', null],
    ['mouse --action:scroll --amount:-3', null],
    ['mouse --action:getposition --output:pos', null],
    ['mouse --action:move --x:5', 'Missing required parameter --y'],
    ['clipboard --action:settext --text:$orderNo$', null],
    ['clipboard --action:gettext --output:copied', null],
    ['clipboard --action:clear', null],
    ['clipboard --action:gettext', 'Missing required parameter --output'],
    ['csv --action:read --file:C:\\Data\\orders.csv --output:orders', null],
    ['csv --action:read --file:orders.csv --delimiter:";" --header:false --encoding:windows-1254 --output:orders', null],
    ['csv --action:write --data:$orders$ --file:out.csv --delimiter:tab --append:true', null],
    ['csv --action:write --file:out.csv', 'Missing required parameter --data'],
    ['zip --action:compress --source:$files$ --destination:C:\\Out\\all.zip', null],
    ['zip --action:extract --file:all.zip --destination:C:\\Out\\all --overwrite:false', null],
    ['zip --action:list --file:all.zip --output:entries', null],
    ['zip --action:extract --file:all.zip', 'Missing required parameter --destination'],
    ['process --action:exists --name:notepad.exe --output:running', null],
    ['process --action:kill --name:$pid$ --tree:true', null],
    ['process --action:list --output:all', null],
    ['process --action:waitexit --name:excel --timeout:30', null],
    ['process --action:exists --name:notepad', 'Missing required parameter --output'],
    ['mail --action:read --server:imap.example.com --credential:$mailbox$ --subject:Invoice --since:$yesterday$ --max:10 --output:messages', null],
    ['mail --action:saveattachments --server:imap.example.com --credential:$mailbox$ --id:$message.Id$ --destination:C:\\Inbox --filter:*.pdf --output:files', null],
    ['mail --action:move --server:imap.example.com --credential:$mailbox$ --id:$message.Id$ --target:Processed', null],
    ['mail --action:delete --server:imap.example.com --port:143 --ssl:false --credential:$mailbox$ --folder:Spam --id:7', null],
    ['mail --action:markread --server:imap.example.com --credential:$mailbox$ --id:7 --read:false', null],
    ['mail --action:read --server:imap.example.com --output:messages', 'Choose the mail account: --vault and --credential (a credential on the Vaults page), or --username and --password'],
    // The account typed in instead of a vault credential.
    ['mail --action:read --server:imap.example.com --username:robot@example.com --password:secret --output:messages', null],
    ['mail --action:send --smtp:mail.example.com --port:465 --username:robot@example.com --password:secret --from:robot@example.com --to:a@example.com --subject:Hi --body:Hello', null],
    ['loop --type:mail --server:imap.example.com --username:robot@example.com --password:secret --variable:msg\nendloop', null],
    ['mail --action:count --server:imap.example.com --credential:$mailbox$ --username:robot@example.com --password:secret --output:n', 'Use either --credential or --username and --password'],
    ['mail --action:count --server:imap.example.com --password:secret --output:n', '--password needs --username'],
    ['loop --type:mail --server:imap.example.com --variable:msg\nendloop', 'Choose the mail account'],
    ['mail --action:send --smtp:mail.example.com --port:465 --authtype:password --from:robot@example.com --to:a@example.com --subject:Hi --body:Hello', '--authtype:password needs the mail account'],
    ['mail --action:move --server:imap.example.com --credential:$mailbox$ --id:7', 'Missing required parameter --target'],
    ['file --action:tobase64 --path:C:\\invoice.pdf --output:data', null],
    ['file --action:frombase64 --path:C:\\out\\copy.pdf --content:$data$', null],
    ['file --action:tobase64 --path:C:\\invoice.pdf', 'Missing required parameter --output'],
    ['file --action:frombase64 --path:C:\\out\\copy.pdf', 'Missing required parameter --content'],
    // Without --smtp: the server's mail settings, so only the message is needed.
    ['mail --action:send --to:a@example.com --subject:Hi --body:Hello', null],
    ['mail --action:send --to:a@example.com --cc:b@example.com --from:"Robot <robot@example.com>" --attachment:C:\\report.pdf --subject:Hi --body:Hello', null],
    ['mail --action:send --to:a@example.com --username:robot@example.com --subject:Hi --body:Hello', '--username needs --smtp'],
    ['mail --action:send --to:a@example.com --port:465 --subject:Hi --body:Hello', '--port needs --smtp'],
    ['mail --action:send --smtp:mail.example.com --to:a@example.com --from:robot@example.com --subject:Hi --body:Hello', '--port is needed with --smtp'],
    ['mail --action:send --smtp:mail.example.com --port:587 --to:a@example.com --subject:Hi --body:Hello', '--from is needed with --smtp'],
    ['mail --action:send --subject:Hi --body:Hello', 'Missing required parameter --to'],
    // The account by vault and credential name, the connection settings, the newer filters and actions.
    ['mail --action:send --smtp:smtp.gmail.com --port:587 --vault:Mail --credential:"Robot box" --security:starttls --timeout:30 --from:bot@company.com --to:a@company.com --replyto:help@company.com --priority:high --subject:Hi --body:Hello', null],
    ['mail --action:send --smtp:relay.company.local --port:25 --authtype:none --security:none --from:bot@company.com --to:a@company.com --subject:Hi --body:Hello', null],
    ['mail --action:send --smtp:smtp.gmail.com --port:587 --ssl:true --credential:$mailCred$ --from:bot@company.com --to:a@company.com --subject:Hi --body:Hello', null],
    ['mail --action:read --server:imap.gmail.com --vault:Mail --credential:"Robot box" --to:robot --body:invoice --before:$today$ --hasattachments:true --ignoresslerrors:true --output:messages', null],
    ['mail --action:count --server:imap.gmail.com --vault:Mail --credential:"Robot box" --unread:true --output:n', null],
    ['mail --action:folders --server:imap.gmail.com --credential:$mailbox$ --output:folders', null],
    ['mail --action:folders --server:imap.gmail.com --credential:$mailbox$ --folder:INBOX --output:folders', 'Unknown parameter --folder'],
    ['mail --action:read --server:imap.gmail.com --credential:$mailbox$ --authtype:none --output:messages', '--authtype'],
    ['mail --action:send --smtp:smtp.gmail.com --port:587 --security:tls13 --from:a@b.c --to:a@b.c --subject:Hi --body:Hello', '--security'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['javascript --code:"return price * (1 + rate);" --inputs:"$price$,rate=0.18" --output:gross', null],
    ['javascript --code:"const s = `${a}`;`nreturn s;" --output:s --timeout:5', null],
    ['javascript --inputs:$price$ --output:x', 'Missing required parameter --code'],
  ])('%s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it.each([
    ['try\n    log --message:a\ncatch\n    log --message:b\nfinally\n    log --message:c\nendtry', null],
    ['try\n    log --message:a\nfinally\n    log --message:c\nendtry', null],
    ['try\n    log --message:a\nendtry', "'try' block requires a 'catch' or 'finally' section"],
    ['try\nfinally\ncatch\nendtry', "'catch' cannot come after 'finally'"],
    ['try\ncatch\nfinally\nfinally\nendtry', "can only have one 'finally'"],
  ])('try/catch/finally: %s', (source, expected) => {
    const diagnostics = analyze(source);
    if (expected === null) expect(diagnostics).toEqual([]);
    else expect(diagnostics.map((diagnostic) => diagnostic.message).join('\n')).toContain(expected);
  });

  it('requires at least one of --seconds / --milliseconds for delay', () => {
    expect(codes(analyze('delay'))).toEqual(['missing-param']);
  });

  it('lets runtask pass arbitrary input/output mappings', () => {
    expect(analyze('runtask --name:Other --customerId:$id$ --totalTo:total')).toEqual([]);
  });

  it('does not repeat param errors on lines that already have syntax errors', () => {
    expect(codes(analyze('log --message:"unterminated'))).toEqual(['unterminated-string']);
  });
});

describe('semantics', () => {
  it('rejects break/continue outside loops', () => {
    expect(codes(analyze('break'))).toEqual(['outside-loop']);
    expect(codes(analyze('if --condition:$x$\n  continue\nendif'))).toEqual(['outside-loop']);
    expect(analyze('loop --type:condition --condition:$x$\n  if --condition:$y$\n    break\n  endif\nendloop')).toEqual([]);
  });

  it('requires input/output declarations at the top (comments allowed before)', () => {
    expect(analyze('comment --text:x\ninput --name:a --type:string\noutput --name:b --type:number\nlog --message:go')).toEqual([]);
    expect(codes(analyze('log --message:go\ninput --name:a --type:string'))).toEqual(['declaration-position']);
    expect(codes(analyze('if --condition:$x$\n  output --name:b --type:string\nendif'))).toEqual(['declaration-position']);
  });

  it('rejects duplicate input/output names', () => {
    expect(codes(analyze('input --name:a --type:string\noutput --name:A --type:string'))).toEqual(['duplicate-declaration']);
  });

  it('requires a catch section in try', () => {
    expect(codes(analyze('try\n  log --message:x\nendtry'))).toEqual(['missing-clause']);
  });

  it('rejects clauses in the wrong order or repeated', () => {
    expect(codes(analyze('if --condition:$a$\nelse\nelseif --condition:$b$\nendif'))).toEqual(['clause-order']);
    expect(codes(analyze('if --condition:$a$\nelse\nelse\nendif'))).toEqual(['duplicate-clause']);
    expect(codes(analyze('try\ncatch\ncatch\nendtry'))).toEqual(['duplicate-clause']);
  });

  it('validates clause params', () => {
    expect(codes(analyze('if --condition:$a$\nelseif\nendif'))).toEqual(['missing-param']);
    expect(codes(analyze('if --condition:$a$\nelse --condition:$b$\nendif'))).toEqual(['unknown-param']);
  });
});

describe('JSON model from the blocks editor', () => {
  it('rejects nested commands under simple commands', () => {
    const commands: Command[] = [
      { id: 'a', type: 'log', params: { message: 'x' }, body: [{ id: 'b', type: 'break', params: {} }] },
    ];
    expect(codes(validateCommands(commands))).toContain('unexpected-body');
  });

  it('rejects a clause attached to the wrong block', () => {
    const commands: Command[] = [
      {
        id: 'a',
        type: 'loop',
        params: { type: 'condition', condition: '$x$' },
        body: [],
        branches: [{ id: 'b', type: 'catch', params: {}, body: [] }],
      },
    ];
    expect(codes(validateCommands(commands))).toEqual(['unexpected-clause']);
  });

  it('reports the command id so the editor can highlight the block', () => {
    const commands: Command[] = [{ id: 'block-42', type: 'log', params: {} }];
    expect(validateCommands(commands)[0]).toMatchObject({ commandId: 'block-42', code: 'missing-param' });
  });
});

describe('commandListSchema', () => {
  const valid: Command[] = [
    { id: 'a', type: 'set', params: { name: 'n', type: 'number', value: '1' } },
    {
      id: 'b',
      type: 'try',
      params: {},
      body: [{ id: 'c', type: 'log', params: { message: '$n$' } }],
      branches: [{ id: 'd', type: 'catch', params: {}, body: [] }],
    },
  ];

  it('accepts a valid tree', () => {
    expect(commandListSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects malformed JSON shapes', () => {
    expect(commandListSchema.safeParse([{ id: 'a', type: 'nope', params: {} }]).success).toBe(false);
    expect(commandListSchema.safeParse([{ id: 'a', type: 'log', params: { message: 5 } }]).success).toBe(false);
    expect(commandListSchema.safeParse([{ type: 'log', params: {} }]).success).toBe(false);
  });

  it('rejects trees that fail command validation', () => {
    const result = commandListSchema.safeParse([{ id: 'x', type: 'log', params: {} }]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Missing required parameter --message');
  });
});

describe('command definitions', () => {
  it('define every command exactly once with a known category', () => {
    for (const name of COMMAND_NAMES) {
      const definition = COMMAND_DEFINITIONS[name];
      expect(definition.name).toBe(name);
      expect(COMMAND_CATEGORIES).toContain(definition.category);
    }
  });

  it('never define the same param twice for any variant', () => {
    for (const definition of Object.values(COMMAND_DEFINITIONS)) {
      const variants = Object.values(definition.discriminator?.variants ?? { base: { params: [] } });
      for (const variant of variants) {
        const names = [...definition.params, ...variant.params].map((param) => param.name);
        expect(new Set(names).size, `${definition.name}: ${names.join(',')}`).toBe(names.length);
      }
    }
  });

  it('give every enum param its allowed values', () => {
    for (const definition of Object.values(COMMAND_DEFINITIONS)) {
      const variants = Object.values(definition.discriminator?.variants ?? {});
      for (const param of [...definition.params, ...variants.flatMap((variant) => variant.params)]) {
        if (param.kind === 'enum') expect(param.values?.length, `${definition.name} --${param.name}`).toBeGreaterThan(0);
      }
    }
  });
});
