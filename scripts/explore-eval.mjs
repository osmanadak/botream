// Measures the AI Task Generator's exploration on back-office pages with the difficulties real ones
// have (tests/explore-eval): frames, table labels, calendars, script dropdowns, drawer menus,
// dialogs, shadow DOM, paging, tabs, dates relative to today. Each scenario's page reports what it
// ended with; the run passes when that is what was asked (and, for computed values, when the
// recording notes the rule and refining computes it in the task).
//
//   pnpm explore:eval -- --self-test
//       solves every scenario with Playwright instead of the AI: checks the pages and the checks
//   pnpm explore:eval -- --server http://localhost:3000 --user admin --password ... [options]
//       explores every scenario with the model set under Settings → AI, on a connected agent
//
// Options: --agent <name> (default: the only online agent) · --only <id,id> · --runs <n> (default 1)
//          --max-steps <n> (default 40) · --port <n> (default 8765) · --host <name the agent reaches
//          this machine by> (default localhost) · --no-refine · --label <text for the report>
// The user and password may come from BOTREAM_EVAL_USER and BOTREAM_EVAL_PASSWORD, the server from
// BOTREAM_EVAL_SERVER. Reports go to tests/explore-eval/results/.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const evalDir = join(root, 'tests/explore-eval');
const siteDir = join(evalDir, 'site');
const { SCENARIOS } = await import(pathToFileURL(join(evalDir, 'scenarios.mjs')).href);

// ─── Options ─────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const selfTest = flag('self-test');
const port = Number(option('port', '8765'));
const host = option('host', 'localhost');
const runs = Math.max(1, Number(option('runs', '1')));
const maxSteps = Number(option('max-steps', '40'));
const only = option('only', '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);
const scenarios = only.length > 0 ? SCENARIOS.filter((scenario) => only.includes(scenario.id)) : SCENARIOS;
if (scenarios.length === 0) throw new Error(`No scenario matches --only ${only.join(',')}; there are: ${SCENARIOS.map((scenario) => scenario.id).join(', ')}`);

// ─── The pages ───────────────────────────────────────────────────────

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
/** What each scenario's page reported last. */
const reported = new Map();

const site = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
  if (request.method === 'POST' && url.pathname === '/__result') {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      try {
        reported.set(url.searchParams.get('scenario'), JSON.parse(body));
      } catch {
        reported.set(url.searchParams.get('scenario'), { invalid: body.slice(0, 200) });
      }
      response.writeHead(204).end();
    });
    return;
  }
  const file = normalize(join(siteDir, decodeURIComponent(url.pathname === '/' ? '/customers.html' : url.pathname)));
  if (!file.startsWith(siteDir) || !existsSync(file)) return void response.writeHead(404).end('Not found');
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(readFileSync(file));
});
await new Promise((resolve) => site.listen(port, '0.0.0.0', resolve));
const pageUrl = (scenario) => `http://${host}:${port}/${scenario.page}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForReport(id, ms) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(100)) if (reported.has(id)) return reported.get(id);
  return reported.get(id);
}

/** The scenario's checks on what its page reported (or one failed check when it reported nothing). */
function checksOf(scenario, outcome, context) {
  if (!outcome) return [{ name: 'the page reported an outcome', pass: false, detail: 'nothing was saved or submitted' }];
  return scenario.check(outcome, context);
}

// ─── Self-test: the reference solutions ─────────────────────────────

async function runSelfTest() {
  const require = createRequire(join(root, 'package.json'));
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
  const results = [];
  try {
    for (const scenario of scenarios) {
      reported.delete(scenario.id);
      const page = await browser.newPage();
      const context = { today: new Date() };
      let error = null;
      try {
        await page.goto(pageUrl(scenario));
        await scenario.solve(page, context);
      } catch (caught) {
        error = caught instanceof Error ? caught.message.split('\n')[0] : String(caught);
      }
      const checks = error ? [{ name: 'reference solution', pass: false, detail: error }] : checksOf(scenario, await waitForReport(scenario.id, 3000), context);
      await page.close();
      results.push({ scenario: scenario.id, title: scenario.title, run: 1, checks, passed: checks.every((item) => item.pass) });
      print(results.at(-1));
    }
  } finally {
    await browser.close();
  }
  return results;
}

// ─── The real thing: explorations through the Botream server ─────────

function botream() {
  const server = option('server', process.env.BOTREAM_EVAL_SERVER ?? 'http://localhost:3000').replace(/\/+$/, '');
  const username = option('user', process.env.BOTREAM_EVAL_USER);
  const password = option('password', process.env.BOTREAM_EVAL_PASSWORD);
  if (!username || !password) throw new Error('Give --user and --password (or BOTREAM_EVAL_USER and BOTREAM_EVAL_PASSWORD) of an Admin or Developer');
  let token = null;
  const login = async () => {
    const response = await fetch(`${server}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    if (!response.ok) throw new Error(`Sign-in to ${server} failed: ${response.status} ${await response.text()}`);
    token = (await response.json()).accessToken;
  };
  /** A JSON request; signs in again when the access token expired. */
  const call = async (method, path, body) => {
    if (!token) await login();
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${server}/api${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status === 401 && attempt === 0) {
        await login();
        continue;
      }
      const text = await response.text();
      const data = text ? JSON.parse(text) : null;
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${data?.message ?? text}`);
      return data;
    }
  };
  return { server, call };
}

async function runExplorations() {
  const { server, call } = botream();
  const shared = await import(pathToFileURL(join(root, 'packages/shared/dist/index.js')).href);
  const agents = await call('GET', '/agents');
  const wanted = option('agent', null);
  const agent = wanted ? agents.find((candidate) => candidate.name === wanted) : agents.filter((candidate) => candidate.status === 'Online').length === 1 ? agents.find((candidate) => candidate.status === 'Online') : null;
  if (!agent) throw new Error(wanted ? `No agent named ${wanted}` : `Choose the agent with --agent: online are ${agents.filter((candidate) => candidate.status === 'Online').map((candidate) => candidate.name).join(', ') || 'none'}`);
  const settings = await call('GET', '/settings').catch(() => []);
  const setting = (key) => settings.find?.((entry) => entry.key === key)?.value;
  const model = option('label', setting('ai.model') ?? 'unknown model');
  console.log(`Exploring on ${agent.name} with ${model} (${server}); pages at http://${host}:${port}/`);

  const results = [];
  for (const scenario of scenarios) {
    for (let run = 1; run <= runs; run++) {
      reported.delete(scenario.id);
      const context = { today: new Date() };
      const started = Date.now();
      const notes = [];
      let session;
      try {
        session = await call('POST', '/ai/explore', { prompt: scenario.prompt, url: pageUrl(scenario), agentId: agent.id, maxSteps });
      } catch (error) {
        // The AI not set up, the agent gone: no scenario can run.
        if (/not set up|cannot explore|offline|not found/i.test(String(error))) throw error;
        results.push({ scenario: scenario.id, title: scenario.title, run, status: 'failed', turns: 0, steps: 0, problems: 1, seconds: 0, summary: '', notes: [], checks: [{ name: 'exploration started', pass: false, detail: error instanceof Error ? error.message : String(error) }], passed: false });
        print(results.at(-1));
        continue;
      }
      for (const until = Date.now() + 20 * 60_000; Date.now() < until; ) {
        await sleep(1500);
        session = await call('GET', `/ai/explore/${session.id}`);
        if (session.question) {
          // The pages are only for the evaluation: clicks are allowed; a question the model cannot answer ends it.
          const decision = session.question.kind === 'approve' ? 'approve' : 'stop';
          if (decision === 'stop') notes.push(`asked the person: ${session.question.text}`);
          await call('POST', `/ai/explore/${session.id}/answer`, { decision });
        }
        if (!['running', 'waiting'].includes(session.status)) break;
      }
      if (['running', 'waiting'].includes(session.status)) {
        notes.push('still running after 20 minutes: stopped');
        session = await call('POST', `/ai/explore/${session.id}/stop`);
      }
      const outcome = await waitForReport(scenario.id, 2000);
      const checks = checksOf(scenario, outcome, context);
      const steps = session.result?.steps ?? [];

      if (scenario.computed) {
        const ruled = steps.filter((step) => step.valueRule);
        checks.push({ name: 'value rule noted', pass: ruled.length > 0, detail: ruled.map((step) => `${step.value} = ${step.valueRule}`).join('; ') || `none (${scenario.computed.reason})` });
        if (!flag('no-refine') && steps.length > 0) {
          try {
            const commands = shared.recordingToCommands(steps, { browserVariable: 'page', createId: (() => { let n = 0; return () => `c${++n}`; })() });
            const refined = await call('POST', '/ai/refine-recording', { code: shared.serializeDsl(commands), goal: scenario.prompt, existingVariables: [] });
            const literal = ruled.map((step) => step.value).find((value) => value && refined.code.includes(value));
            const computes = /variable\s+--action:(adddays|addmonths|addyears|getpart)|--value:now\b|\$System\.(Date|Year|Month|Day)\$/i.test(refined.code);
            checks.push({ name: 'computed in the task', pass: computes && !literal, detail: computes ? (literal ? `still types ${literal}` : 'date commands') : 'no date commands in the refined task' });
          } catch (error) {
            checks.push({ name: 'computed in the task', pass: false, detail: `refining failed: ${error instanceof Error ? error.message : String(error)}` });
          }
        }
      }

      results.push({
        scenario: scenario.id,
        title: scenario.title,
        run,
        status: session.status,
        turns: session.turns,
        steps: steps.length,
        problems: session.log.filter((entry) => entry.kind === 'problem').length,
        seconds: Math.round((Date.now() - started) / 1000),
        summary: session.result?.summary ?? session.message ?? '',
        notes,
        checks,
        passed: checks.every((item) => item.pass),
      });
      print(results.at(-1));
    }
  }
  return { model, agent: agent.name, results };
}

// ─── Report ──────────────────────────────────────────────────────────

function print(result) {
  const failed = result.checks.filter((item) => !item.pass);
  const extra = result.turns === undefined ? '' : ` · ${result.turns} turns, ${result.steps} steps, ${result.problems} problems, ${result.seconds} s`;
  console.log(`${result.passed ? 'PASS' : 'FAIL'}  ${result.scenario}${runs > 1 ? ` #${result.run}` : ''}${extra}`);
  for (const item of failed) console.log(`      ✗ ${item.name}: ${item.detail}`);
  for (const note of result.notes ?? []) console.log(`      · ${note}`);
}

function report(model, agent, results) {
  const passed = results.filter((result) => result.passed).length;
  const checks = results.flatMap((result) => result.checks);
  const summary = `${passed}/${results.length} scenario runs passed, ${checks.filter((item) => item.pass).length}/${checks.length} checks`;
  console.log(`\n${summary}`);
  if (selfTest) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const directory = join(evalDir, 'results');
  mkdirSync(directory, { recursive: true });
  const name = `${stamp}-${model.replace(/[^\w.-]+/g, '_')}`;
  writeFileSync(join(directory, `${name}.json`), `${JSON.stringify({ model, agent, at: new Date().toISOString(), summary, results }, null, 2)}\n`);
  const rows = results.map((result) => `| ${result.scenario}${runs > 1 ? ` #${result.run}` : ''} | ${result.passed ? '✅' : '❌'} | ${result.turns} | ${result.steps} | ${result.problems} | ${result.seconds} s | ${result.checks.filter((item) => !item.pass).map((item) => `${item.name}: ${item.detail}`).join('<br>') || ''} |`);
  writeFileSync(
    join(directory, `${name}.md`),
    [`# Exploration evaluation · ${model}`, '', `${new Date().toLocaleString()} · agent ${agent} · ${summary}`, '', '| Scenario | Result | Turns | Steps | Problems | Time | Failed checks |', '|---|---|---|---|---|---|---|', ...rows, ''].join('\n'),
  );
  console.log(`Report: tests/explore-eval/results/${name}.md`);
}

try {
  if (selfTest) {
    const results = await runSelfTest();
    report('reference', 'Playwright', results);
    process.exitCode = results.every((result) => result.passed) ? 0 : 1;
  } else {
    const { model, agent, results } = await runExplorations();
    report(model, agent, results);
    const minimum = option('min', null);
    if (minimum !== null && results.filter((result) => result.passed).length / results.length < Number(minimum)) process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  site.close();
}
