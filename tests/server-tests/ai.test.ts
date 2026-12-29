import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parseDsl, validateCommands, type GenerateTaskResponse, type RefineRecordingResponse } from '@botream/shared';
import { buildSystemPrompt, buildUserPrompt, commandReference, extractCode, selectCommands } from '../../server/src/services/ai-prompt.js';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: { model: string; messages: { role: string; content: string }[]; max_tokens: number; stream: boolean };
}

let app: FastifyInstance;
const calls: Call[] = [];
let answers: (() => Response)[] = [];

const API_KEY = 'nvapi-test-key-1234567890';
const reply = (content: string) => () => Response.json({ choices: [{ message: { role: 'assistant', content } }] });

beforeAll(async () => {
  app = await createTestApp({
    aiFetch: async (url, init) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Call['body'] });
      const next = answers.shift();
      if (!next) throw new Error('No fake answer left');
      return next();
    },
  });
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  calls.length = 0;
  answers = [];
});

async function configure(extra: Record<string, unknown> = {}): Promise<void> {
  const admin = (await login(app, 'admin')).body.accessToken;
  const response = await app.inject({
    method: 'PUT',
    url: '/api/settings',
    headers: bearer(admin),
    payload: { values: { 'ai.apiKey': API_KEY, 'ai.baseUrl': 'https://ai.example.com/v1/', 'ai.model': 'z-ai/glm-5.3', 'ai.maxTokens': 2048, ...extra } },
  });
  expect(response.statusCode).toBe(200);
}

async function generate(username: string, payload: object) {
  const token = (await login(app, username)).body.accessToken;
  return app.inject({ method: 'POST', url: '/api/ai/generate-task', headers: bearer(token), payload });
}

describe('AI task generator', () => {
  it('asks the configured model with the command index and the reference the request needs, and returns the code', async () => {
    await configure();
    answers.push(() =>
      Response.json({
        choices: [{ message: { role: 'assistant', content: 'Here is the task:\n```botream\nlog --message:"Hello"\ndelay --seconds:1\n```\nDone.' } }],
        usage: { prompt_tokens: 7000, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 4352 } },
      }),
    );

    const response = await generate('developer', { prompt: 'Log hello and wait a second', mode: 'replace' });
    expect(response.statusCode).toBe(200);
    expect(response.json<GenerateTaskResponse>()).toEqual({ code: 'log --message:"Hello"\ndelay --seconds:1', problems: [], model: 'z-ai/glm-5.3' });

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe('https://ai.example.com/v1/chat/completions');
    expect(call!.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(call!.body).toMatchObject({ model: 'z-ai/glm-5.3', max_tokens: 2048, stream: false });
    // The system message is the same for every request (cached by the provider); it names every command.
    expect(call!.body.messages[0]!.content).toBe(buildSystemPrompt());
    expect(call!.body.messages[0]!.content).toContain('- capture:');
    // The user message describes the core commands and those the request points at, not the rest.
    const user = call!.body.messages[1]!.content;
    expect(user).toContain('Log hello and wait a second');
    expect(user).toContain('- delay:');
    expect(user).toContain('- wait:');
    expect(user).not.toContain('- capture:');
    expect(user).not.toContain('- excel:');
    // Web element waits belong to capture: only named here.
    expect(user).toMatch(/also .*\belement\b.*their params are not listed here/);

    const audit = await app.prisma.auditLog.findFirst({ where: { action: 'AI_GENERATE_TASK' }, orderBy: { id: 'desc' } });
    expect(JSON.parse(audit!.details!)).toMatchObject({ usage: { promptTokens: 7000, cachedTokens: 4352, completionTokens: 40 } });
  });

  it('gives the repair round the reference of the commands the answer used, after the same start', async () => {
    await configure();
    answers.push(
      reply('```botream\nexcel --action:frobnicate --session:Book\nwait --type:element --dompath:"#x"\n```'),
      reply('```botream\nlog --message:x\n```'),
    );
    await generate('developer', { prompt: 'Log x', mode: 'replace' });
    expect(calls).toHaveLength(2);
    // The repair starts like the first request, so the provider's prompt cache applies.
    expect(calls[1]!.body.messages.slice(0, 2)).toEqual(calls[0]!.body.messages);
    const repair = calls[1]!.body.messages.at(-1)!.content;
    expect(repair).toContain('# Reference of the commands you used');
    expect(repair).toContain('- excel:');
    // wait was sent without its web variants: now it goes in full.
    expect(repair).toMatch(/\n {6}element( - |:)/);
    expect(repair).toContain('The code has these problems');
  });
  it('sends the current code when appending and asks once to fix invalid code', async () => {
    await configure();
    answers.push(reply('```\nlog --mesage:x\n```'), reply('```botream\nlog --message:x\n```'));

    const response = await generate('developer', { prompt: 'Log x', mode: 'append', currentCode: 'set --name:total --type:number --value:1' });
    expect(response.json<GenerateTaskResponse>()).toMatchObject({ code: 'log --message:x', problems: [] });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body.messages[1]!.content).toContain('set --name:total --type:number --value:1');
    expect(calls[1]!.body.messages.at(-1)!.content).toContain('The code has these problems');
  });

  it('says so when the answer was cut off at the token limit, without a repair round', async () => {
    await configure();
    answers.push(() =>
      Response.json({ choices: [{ finish_reason: 'length', message: { content: '```botream\ncomment --text:"Step 1"\nfolder --action:exists --path:C:\\R' } }] }),
    );
    const response = await generate('developer', { prompt: 'A long task' });
    const body = response.json<GenerateTaskResponse>();
    expect(calls).toHaveLength(1);
    expect(body.code).toBe('comment --text:"Step 1"\nfolder --action:exists --path:C:\\R');
    expect(body.problems[0]).toContain('cut off at the maximum answer length (2048 tokens)');

    // All tokens spent on thinking: no code at all.
    answers.push(() => Response.json({ choices: [{ finish_reason: 'length', message: { content: '' } }] }));
    const empty = await generate('developer', { prompt: 'A long task' });
    expect(empty.statusCode).toBe(502);
    expect(empty.json().message).toContain('whole answer length (2048 tokens) for thinking');
  });

  it('reports problems the model could not fix', async () => {
    await configure();
    answers.push(reply('```\nfrobnicate --x:1\n```'), reply('```\nfrobnicate --x:1\n```'));
    const response = await generate('developer', { prompt: 'Something odd' });
    const body = response.json<GenerateTaskResponse>();
    expect(body.code).toBe('frobnicate --x:1');
    expect(body.problems[0]).toMatch(/^Line 1: Unknown command 'frobnicate'/);
  });

  it('explains when it is not set up, when the provider fails, and who may use it', async () => {
    const notSetUp = await generate('developer', { prompt: 'Anything' });
    expect(notSetUp.statusCode).toBe(409);
    expect(notSetUp.json().message).toContain('Administration → Settings → AI');

    await configure();
    answers.push(() => Response.json({ error: { message: 'Invalid API key' } }, { status: 401 }));
    const failed = await generate('developer', { prompt: 'Anything' });
    expect(failed.statusCode).toBe(502);
    expect(failed.json().message).toBe('The AI service answered 401: Invalid API key');
    expect(JSON.stringify(failed.json())).not.toContain(API_KEY);

    answers.push(() => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    const slow = await generate('developer', { prompt: 'Anything' });
    expect(slow.statusCode).toBe(504);
    expect(slow.json().message).toContain('did not answer within 600 s');

    expect((await generate('runner', { prompt: 'Anything' })).statusCode).toBe(403);
    expect((await generate('developer', { prompt: '  ' })).statusCode).toBe(400);
  });
});

describe('model parameters', () => {
  const rejection = (message: string) => () => Response.json({ error: { message, type: 'invalid_request_error' } }, { status: 400 });

  it('uses max_completion_tokens for models that do not take max_tokens, and remembers it', async () => {
    await configure();
    answers.push(
      rejection("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."),
      reply('```botream\nlog --message:"one"\n```'),
      reply('```botream\nlog --message:"two"\n```'),
    );
    expect((await generate('developer', { prompt: 'Log one' })).json<GenerateTaskResponse>().code).toBe('log --message:"one"');
    const sent = calls.map((call) => call.body as unknown as Record<string, unknown>);
    expect(sent[0]).toMatchObject({ max_tokens: 2048 });
    expect(sent[1]).toMatchObject({ max_completion_tokens: 2048 });
    expect(sent[1]).not.toHaveProperty('max_tokens');

    // The next request asks the right way at once.
    expect((await generate('developer', { prompt: 'Log two' })).json<GenerateTaskResponse>().code).toBe('log --message:"two"');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body as unknown as Record<string, unknown>).toMatchObject({ max_completion_tokens: 2048 });
  });

  it('leaves out the temperature for models that only take their default', async () => {
    await configure({ 'ai.model': 'o-reasoning' });
    answers.push(
      rejection("Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported."),
      reply('```botream\nlog --message:"ok"\n```'),
    );
    expect((await generate('developer', { prompt: 'Log ok' })).statusCode).toBe(200);
    expect(calls[1]!.body as unknown as Record<string, unknown>).not.toHaveProperty('temperature');
    expect(calls[1]!.body as unknown as Record<string, unknown>).not.toHaveProperty('top_p');
  });

  it('reports other 400 answers as they are', async () => {
    await configure();
    answers.push(rejection('The model `nope` does not exist'));
    const failed = await generate('developer', { prompt: 'Anything' });
    expect(failed.json().message).toBe('The AI service answered 400: The model `nope` does not exist');
    expect(calls).toHaveLength(1);
  });
});
describe('refining recordings', () => {
  const recorded = [
    'browser --action:open --url:"https://crm.example.com" --output:page',
    'capture --browser:$page$ --action:settext --dompath:"//input[@id=\'search\']" --value:"Ahmet"',
    'capture --browser:$page$ --action:click --dompath:"//button[.=\'Ara\']"',
  ].join('\n');
  const refine = async (payload: object) => {
    const token = (await login(app, 'developer')).body.accessToken;
    return app.inject({ method: 'POST', url: '/api/ai/refine-recording', headers: bearer(token), payload });
  };

  it('refines a recording, sends back a version that invents elements, and lists the changes', async () => {
    await configure();
    const good = [
      'input --name:customer --type:string --default:"Ahmet"',
      'step --description:"Search the customer"',
      '    browser --action:open --url:"https://crm.example.com" --output:page',
      '    capture --browser:$page$ --action:settext --dompath:"//input[@id=\'search\']" --value:$customer$',
      '    capture --browser:$page$ --action:click --dompath:"//button[.=\'Ara\']"',
      'endstep',
    ].join('\n');
    answers.push(
      reply('```botream\ncapture --browser:$page$ --action:click --dompath:"#made-up"\n```\n- Invented a button'),
      reply(`\`\`\`botream\n${good}\n\`\`\`\n- Grouped into a step\n- The search term is an input`),
    );

    const response = await refine({ code: recorded, goal: 'Find a customer', existingVariables: ['page'] });
    expect(response.statusCode).toBe(200);
    expect(response.json<RefineRecordingResponse>()).toEqual({ code: good, problems: [], changes: ['Grouped into a step', 'The search term is an input'], model: 'z-ai/glm-5.3' });
    expect(calls[0]!.body.messages[0]!.content).toContain('NEVER change how an element is found');
    expect(calls[0]!.body.messages[1]!.content).toContain('What the recording is for: Find a customer');
    expect(calls[0]!.body.messages[1]!.content).toContain('use them, do not declare them again): page');
    expect(calls[1]!.body.messages.at(-1)!.content).toContain('capture uses an element that was not recorded: #made-up');
  });

  it('returns the problems when the model keeps inventing elements', async () => {
    await configure();
    answers.push(reply('```botream\ncapture --browser:$page$ --action:click --dompath:"#a"\n```'), reply('```botream\ncapture --browser:$page$ --action:click --dompath:"#b"\n```'));
    const body = (await refine({ code: recorded })).json<RefineRecordingResponse>();
    expect(body.problems).toEqual(['capture uses an element that was not recorded: #b']);
    expect((await refine({ code: '' })).statusCode).toBe(400);
  });
});
describe('AI prompts', () => {
  it('uses a valid example and covers every command', () => {
    const prompt = buildSystemPrompt();
    const example = extractCode(prompt.slice(prompt.indexOf('# Example')));
    const parsed = parseDsl(example);
    expect(parsed.diagnostics).toEqual([]);
    expect(validateCommands(parsed.commands).filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
    for (const keyword of ['capture', 'desktop', 'excel', 'restapi', 'runtask', 'queue', 'sap']) expect(prompt).toContain(`- ${keyword}`);
    for (const keyword of ['elseif', 'catch', 'finally']) expect(commandReference()).toContain(`- ${keyword}`);
  });

  it('chooses the commands a request needs from its words, in English and Turkish', () => {
    const chosen = (text: string, code = '') => [...selectCommands([text], code)];
    expect(chosen('Excel dosyasındaki her satır için web sitesinde arama yap')).toEqual(expect.arrayContaining(['excel', 'browser', 'capture', 'wait', 'datatable']));
    expect(chosen('Gelen kutusundaki faturaların eklerini kaydet')).toEqual(expect.arrayContaining(['mail', 'document']));
    expect(chosen('Read the invoices from the mailbox and ask AI for the totals')).toEqual(expect.arrayContaining(['mail', 'ai']));
    // Short words only as whole words: "ait" and "ekle" ask for neither ai nor mail.
    expect(chosen('Bu kayda ait değeri listeye ekle')).not.toEqual(expect.arrayContaining(['ai']));
    expect(chosen('Bu kayda ait değeri listeye ekle')).not.toContain('mail');
    // Commands of the current code always go along.
    expect(chosen('Add a log line', 'sap --action:logon --system:PRD')).toContain('sap');
    expect(chosen('log hello')).not.toContain('browser');
  });

  it('only includes the current code when appending to it', () => {
    expect(buildUserPrompt('Do it', 'log --message:a', 'append')).toContain('log --message:a');
    expect(buildUserPrompt('Do it', 'log --message:a', 'replace')).not.toContain('log --message:a');
    expect(buildUserPrompt('Do it', '', 'append')).not.toContain('already contains');
  });

  it('extracts code from fenced and plain answers', () => {
    expect(extractCode('Sure!\n```botream\r\nlog --message:a\r\n```\nBye')).toBe('log --message:a');
    expect(extractCode('log --message:b\n')).toBe('log --message:b');
    // Cut off before the closing fence.
    expect(extractCode('```botream\nlog --message:c\ndelay --sec')).toBe('log --message:c\ndelay --sec');
  });
});
