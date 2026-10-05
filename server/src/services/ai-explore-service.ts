import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import {
  EXPLORE_CAPABILITY,
  EXPLORE_EVENTS,
  RISKY_LABEL,
  recordedStepSchema,
  type ExploreAnswer,
  type ExploreLogEntry,
  type ExploreQuestion,
  type ExploreSessionDto,
  type ExploreStatus,
  type RecordedStep,
} from '@task1/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { AiClient, AiConfig, ChatMessage } from './ai-client.js';
import { parseJsonObject } from './ai-command-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { CaptureService } from './capture-service.js';

/** How long the agent may take for one browser step (page loads included). */
const AGENT_STEP_TIMEOUT_MS = 90_000;
/** How long a question waits for the person before the exploration stops. */
const ANSWER_TIMEOUT_MS = 15 * 60_000;
/** Finished sessions are kept this long for the page to read their result. */
const KEEP_FINISHED_MS = 30 * 60_000;
const MAX_LOG = 300;

/** An interactive element of a page snapshot, numbered by the agent. */
interface PageElement {
  n: number;
  tag: string;
  type?: string;
  role?: string;
  text?: string;
  label?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  href?: string;
  options?: string[];
  offscreen?: boolean;
}

interface Snapshot {
  url: string;
  title: string;
  text: string;
  elements: PageElement[];
}

interface ModelAction {
  type: string;
  element?: number;
  text?: string;
  option?: string;
  keys?: string;
  url?: string;
  amount?: number;
  username?: number;
  password?: number;
  submit?: number;
  question?: string;
  summary?: string;
}

interface Session {
  id: string;
  userId: number;
  agentId: number;
  agentName: string;
  prompt: string;
  startUrl: string;
  maxSteps: number;
  status: ExploreStatus;
  turns: number;
  snapshot: Snapshot | null;
  steps: RecordedStep[];
  /** What was done so far, one line each, for the model. */
  history: string[];
  log: ExploreLogEntry[];
  question: ExploreQuestion | null;
  answer: ((answer: ExploreAnswer) => void) | null;
  stopRequested: boolean;
  summary: string | null;
  message: string | null;
}

const SYSTEM_PROMPT = `You operate a web browser for a person, so that what you do can be recorded and turned into an RPA automation (Robira). Work like a careful person: do exactly what the task asks, step by step, on the pages it needs, nothing else.
Each turn you get the task, what was done so far, and the current page: its address, title, the start of its visible text and its interactive elements, numbered [n].
Answer with exactly one JSON object and nothing else: {"thought": "<one short sentence>", "action": <one action>}. Actions:
- {"type": "click", "element": n}
- {"type": "type", "element": n, "text": "..."}  (replaces the field's content)
- {"type": "select", "element": n, "option": "<visible option text>"}
- {"type": "check", "element": n} / {"type": "uncheck", "element": n}
- {"type": "press", "element": n, "keys": "[ENTER]"}  (keys like [ENTER], [TAB], [CTRL+A])
- {"type": "navigate", "url": "https://..."}
- {"type": "scroll", "amount": -3}  (negative scrolls down, positive up)
- {"type": "login", "username": n, "password": n, "submit": n}  when a login form must be filled: never type passwords; the person logs in by hand and the automation will use a credential from a vault.
- {"type": "ask_user", "question": "..."}  when only the person can go on (a captcha, a code sent to them, a choice or data you do not have).
- {"type": "done", "summary": "<what the automation does, or why the task cannot be done>"}
Rules:
- Use only element numbers of the current page; numbers change after every action.
- When an action fails, try another way (another element, scroll, wait by reading the page again with a scroll of 0).
- When the task needs a value it does not give (a customer name, a date), use a realistic example: it becomes an input of the automation.
- Never buy, pay, send, delete, approve or submit anything the task does not explicitly ask for.
- Finish with done as soon as the task is complete.`;

/**
 * The AI task generator in explore mode: the model drives a browser on an agent (the tray app)
 * one action at a time; each action is captured as the recorder captures it (exact element
 * properties), so the generated task uses real elements instead of placeholders. Clicks that
 * cannot be undone wait for the person's approval, logins are done by hand, and the person can
 * stop at any time. The session lives in memory; the page polls it.
 */
export class AiExploreService {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly captures: CaptureService,
    private readonly ai: AiClient,
    private readonly audit: AuditService,
    private readonly log: FastifyBaseLogger,
  ) {}

  async start(request: { prompt: string; url: string; agentId?: number | undefined; maxSteps: number }, actor: AuthUser, ipAddress: string): Promise<ExploreSessionDto> {
    const config = await this.ai.config('The AI Task Generator');
    const agentId = await this.captures.pickAgent(request.agentId);
    const agent = await this.prisma.agent.findUniqueOrThrow({ where: { id: agentId }, select: { name: true } });
    if (!this.hub.agentSupports(agentId, EXPLORE_CAPABILITY)) {
      throw AppError.conflict(`Agent '${agent.name}' cannot explore: it needs the Robira Agent tray app of this version or later (the Windows service has no desktop)`);
    }
    if ([...this.sessions.values()].some((session) => session.agentId === agentId && (session.status === 'running' || session.status === 'waiting'))) {
      throw AppError.conflict(`Agent '${agent.name}' is already exploring; stop that first`);
    }
    const session: Session = {
      id: randomUUID(),
      userId: actor.id,
      agentId,
      agentName: agent.name,
      prompt: request.prompt,
      startUrl: request.url,
      maxSteps: request.maxSteps,
      status: 'running',
      turns: 0,
      snapshot: null,
      steps: [],
      history: [],
      log: [],
      question: null,
      answer: null,
      stopRequested: false,
      summary: null,
      message: null,
    };
    this.sessions.set(session.id, session);
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.aiExplore,
      entityType: 'Agent',
      entityId: String(agentId),
      details: { model: config.model, host: new URL(request.url).host, promptLength: request.prompt.length },
      ipAddress,
    });
    void this.run(session, config);
    return this.dto(session);
  }

  get(id: string, actor: AuthUser): ExploreSessionDto {
    return this.dto(this.owned(id, actor));
  }

  answer(id: string, actor: AuthUser, answer: ExploreAnswer): ExploreSessionDto {
    const session = this.owned(id, actor);
    if (!session.answer) throw AppError.conflict('The exploration is not waiting for an answer');
    session.answer(answer);
    return this.dto(session);
  }

  stop(id: string, actor: AuthUser): ExploreSessionDto {
    const session = this.owned(id, actor);
    session.stopRequested = true;
    session.answer?.({ decision: 'stop' });
    return this.dto(session);
  }

  private owned(id: string, actor: AuthUser): Session {
    const session = this.sessions.get(id);
    if (!session || session.userId !== actor.id) throw AppError.notFound('Exploration not found');
    return session;
  }

  private dto(session: Session): ExploreSessionDto {
    const finished = session.status === 'done' || session.status === 'stopped';
    return {
      id: session.id,
      status: session.status,
      agentName: session.agentName,
      url: session.snapshot?.url ?? null,
      title: session.snapshot?.title ?? null,
      turns: session.turns,
      maxSteps: session.maxSteps,
      log: session.log,
      question: session.question,
      result: finished ? { steps: session.steps, summary: session.summary ?? '' } : null,
      message: session.message,
    };
  }

  private note(session: Session, kind: ExploreLogEntry['kind'], text: string): void {
    session.log.push({ at: new Date().toISOString(), kind, text });
    if (session.log.length > MAX_LOG) session.log.splice(0, session.log.length - MAX_LOG);
  }

  private async run(session: Session, config: AiConfig): Promise<void> {
    try {
      this.note(session, 'info', `Opening ${session.startUrl} on ${session.agentName}`);
      const opened = await this.agent(session, EXPLORE_EVENTS.start, { sessionId: session.id, url: session.startUrl });
      this.record(session, opened.step);
      session.snapshot = opened.snapshot;

      while (!session.stopRequested) {
        if (session.turns >= session.maxSteps) {
          session.summary = `Stopped after ${session.maxSteps} steps; the task may be incomplete.`;
          this.note(session, 'problem', session.summary);
          break;
        }
        session.turns++;
        const { thought, action } = await this.decide(session, config);
        if (thought) this.note(session, 'thought', thought);
        if (action.type === 'done') {
          session.summary = action.summary?.trim() || 'Done.';
          this.note(session, 'info', session.summary);
          break;
        }
        await this.perform(session, action);
      }
      session.status = session.stopRequested && session.summary === null ? 'stopped' : 'done';
      session.summary ??= 'Stopped by the user.';
    } catch (error) {
      session.status = 'failed';
      session.message = error instanceof AppError ? error.message : 'The exploration failed';
      this.note(session, 'problem', session.message);
      if (!(error instanceof AppError)) this.log.error({ err: error }, 'AI exploration failed');
    } finally {
      session.question = null;
      session.answer = null;
      this.hub.emitToAgent(session.agentId, EXPLORE_EVENTS.end, { sessionId: session.id });
      setTimeout(() => this.sessions.delete(session.id), KEEP_FINISHED_MS).unref();
    }
  }

  /** One model turn: the next action (one repair round when the answer is not the JSON asked for). */
  private async decide(session: Session, config: AiConfig): Promise<{ thought: string; action: ModelAction }> {
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: this.turnPrompt(session) },
    ];
    const first = await this.ai.complete(config, messages);
    let parsed = parseJsonObject(first.content);
    if (!parsed?.action) {
      const second = await this.ai.complete(config, [
        ...messages,
        { role: 'assistant', content: first.content },
        { role: 'user', content: 'Answer with only the JSON object {"thought": ..., "action": {...}}.' },
      ]);
      parsed = parseJsonObject(second.content);
    }
    const action = parsed?.action;
    if (!action || typeof action !== 'object' || typeof (action as ModelAction).type !== 'string') {
      throw new AppError(502, 'AI_ERROR', 'The model did not answer with an action');
    }
    return { thought: typeof parsed?.thought === 'string' ? parsed.thought : '', action: action as ModelAction };
  }

  private turnPrompt(session: Session): string {
    const page = session.snapshot;
    return [
      `Task: ${session.prompt}`,
      `Started at: ${session.startUrl}`,
      '',
      session.history.length > 0 ? `Done so far:\n${session.history.slice(-30).map((line, index) => `${index + 1}. ${line}`).join('\n')}` : 'Nothing done yet.',
      '',
      page ? `Current page: ${page.url}\nTitle: ${page.title}\nVisible text (start): ${page.text.slice(0, 2000)}\n\nElements:\n${page.elements.map(describeElement).join('\n') || '(none)'}` : 'The page could not be read.',
    ].join('\n');
  }

  private async perform(session: Session, action: ModelAction): Promise<void> {
    const element = (n: number | undefined) => (n === undefined ? undefined : session.snapshot?.elements.find((candidate) => candidate.n === n));

    switch (action.type) {
      case 'login': {
        const username = element(action.username);
        const password = element(action.password);
        if (!username || !password) return this.observe(session, 'login needs the numbers of the user name and password fields');
        // Recorded, not done: the automation types the vault credential; the person logs in by hand now.
        for (const [field, value] of [
          [action.username, '$login.Username$'],
          [action.password, '$login.Password$'],
        ] as const) {
          const reply = await this.agent(session, EXPLORE_EVENTS.act, { sessionId: session.id, action: { type: 'type', element: field, text: value, perform: false } });
          this.record(session, reply.step);
          session.snapshot = reply.snapshot;
          // Numbers stay valid: recording without acting re-reads the same page.
        }
        if (element(action.submit)) {
          const reply = await this.agent(session, EXPLORE_EVENTS.act, { sessionId: session.id, action: { type: 'click', element: action.submit, perform: false } });
          this.record(session, reply.step);
        }
        this.note(session, 'action', 'Recorded the login form (the task will use a vault credential)');
        const answer = await this.ask(session, { kind: 'login', text: `Log in by hand in the browser on ${session.agentName}, then click Continue.` });
        if (answer.decision === 'stop') return;
        session.history.push('The login form was filled and submitted (by the person).');
        return this.read(session);
      }
      case 'ask_user': {
        const answer = await this.ask(session, { kind: 'ask', text: action.question?.trim() || 'The model needs your help in the browser.' });
        if (answer.decision === 'stop') return;
        session.history.push(`Asked the person: ${action.question ?? ''} → ${answer.text?.trim() || 'they did it in the browser'}`);
        return this.read(session);
      }
      case 'click':
      case 'type':
      case 'select':
      case 'check':
      case 'uncheck':
      case 'press': {
        const target = element(action.element);
        if (!target) return this.observe(session, `there is no element [${action.element ?? '?'}] on this page`);
        let perform = true;
        const label = `${target.text ?? ''} ${target.label ?? ''} ${target.value ?? ''}`;
        if ((action.type === 'click' || action.type === 'press') && RISKY_LABEL.test(label)) {
          const answer = await this.ask(session, { kind: 'approve', text: `The model wants to click ${describeElement(target)}. This may not be undoable.` });
          if (answer.decision === 'stop') return;
          perform = answer.decision === 'approve';
        }
        const reply = await this.agent(session, EXPLORE_EVENTS.act, {
          sessionId: session.id,
          action: { type: action.type, element: target.n, text: action.text, option: action.option, keys: action.keys, perform },
        });
        if (reply.error) return this.observe(session, `${action.type} on [${target.n}] failed: ${reply.error}`, reply.snapshot);
        this.record(session, reply.step);
        session.snapshot = reply.snapshot;
        const what = `${action.type} ${describeElement(target)}${action.text ? ` with "${action.text}"` : action.option ? ` → "${action.option}"` : action.keys ? ` ${action.keys}` : ''}`;
        session.history.push(perform ? what : `${what} (recorded but not done: the person did not allow it)`);
        this.note(session, 'action', perform ? what : `Recorded without clicking: ${describeElement(target)}`);
        return;
      }
      case 'navigate':
      case 'scroll': {
        const reply = await this.agent(session, EXPLORE_EVENTS.act, { sessionId: session.id, action: { type: action.type, url: action.url, amount: action.amount ?? -3 } });
        if (reply.error) return this.observe(session, `${action.type} failed: ${reply.error}`, reply.snapshot);
        if (action.type === 'navigate' || (action.amount ?? -3) !== 0) this.record(session, reply.step);
        session.snapshot = reply.snapshot;
        const what = action.type === 'navigate' ? `went to ${action.url}` : `scrolled ${(action.amount ?? -3) < 0 ? 'down' : 'up'}`;
        session.history.push(what);
        this.note(session, 'action', what);
        return;
      }
      default:
        return this.observe(session, `unknown action "${action.type}"`);
    }
  }

  /** Tells the model (next turn) what went wrong, and the person in the log. */
  private observe(session: Session, problem: string, snapshot?: Snapshot): void {
    session.history.push(`FAILED: ${problem}`);
    this.note(session, 'problem', problem);
    if (snapshot) session.snapshot = snapshot;
  }

  private async read(session: Session): Promise<void> {
    const reply = await this.agent(session, EXPLORE_EVENTS.act, { sessionId: session.id, action: { type: 'read' } });
    session.snapshot = reply.snapshot;
  }

  private record(session: Session, step: unknown): void {
    const parsed = recordedStepSchema.safeParse(step);
    if (parsed.success) session.steps.push(parsed.data);
    else if (step !== undefined && step !== null) this.log.warn({ issues: parsed.error.issues.slice(0, 3) }, 'An explored step could not be recorded');
  }

  /** Waits for the person (approve, log in, help); stops after a long silence. */
  private ask(session: Session, question: ExploreQuestion): Promise<ExploreAnswer> {
    if (session.stopRequested) return Promise.resolve({ decision: 'stop' });
    session.question = question;
    session.status = 'waiting';
    this.note(session, 'info', question.text);
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish({ decision: 'stop' }), ANSWER_TIMEOUT_MS);
      timer.unref();
      const finish = (answer: ExploreAnswer) => {
        clearTimeout(timer);
        session.answer = null;
        session.question = null;
        if (answer.decision === 'stop') session.stopRequested = true;
        else session.status = 'running';
        resolve(answer);
      };
      session.answer = finish;
    });
  }

  private async agent(session: Session, event: string, payload: object): Promise<{ step?: unknown; error?: string; snapshot: Snapshot }> {
    const reply = (await this.hub.requestFromAgent(session.agentId, event, payload, AGENT_STEP_TIMEOUT_MS)) as { ok?: boolean; reason?: string; result?: { step?: unknown; error?: string; snapshot: Snapshot } } | null;
    if (!reply) throw AppError.conflict(`Agent '${session.agentName}' did not answer (offline, or the page did not load within ${AGENT_STEP_TIMEOUT_MS / 1000} s)`);
    if (!reply.ok || !reply.result) throw AppError.conflict(reply.reason ?? 'The agent could not do the step');
    return reply.result;
  }
}

/** `[3] button "Search"`, `[7] input type=email label="E-mail" value="a@b.c"`: one line for the model. */
export function describeElement(element: PageElement): string {
  const kind = [element.tag, element.type ? `type=${element.type}` : null, element.role ? `role=${element.role}` : null].filter(Boolean).join(' ');
  const parts = [
    `[${element.n}] ${kind}`,
    element.text ? `"${element.text}"` : null,
    element.label && element.label !== element.text ? `label="${element.label}"` : null,
    element.value ? `value="${element.value}"` : null,
    element.checked !== undefined ? (element.checked ? 'checked' : 'unchecked') : null,
    element.disabled ? 'disabled' : null,
    element.href ? `href=${element.href}` : null,
    element.options ? `options=${JSON.stringify(element.options)}` : null,
    element.offscreen ? '(below/above the visible area)' : null,
  ];
  return parts.filter(Boolean).join(' ');
}
