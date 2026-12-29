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
} from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { AiClient, AiConfig, ChatMessage } from './ai-client.js';
import { parseJsonObject } from './ai-command-service.js';
import { describeChange, describeElement, describeToday, type Snapshot } from './ai-explore-page.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import { agentUserOf } from './agent-targets.js';
import type { CaptureService } from './capture-service.js';
import type { SettingsService } from './settings-service.js';

/** How long the agent may take for one browser step (page loads included). */
const AGENT_STEP_TIMEOUT_MS = 90_000;
/** How long a question waits for the person before the exploration stops. */
const ANSWER_TIMEOUT_MS = 15 * 60_000;
/** Finished sessions are kept this long for the page to read their result. */
const KEEP_FINISHED_MS = 30 * 60_000;
const MAX_LOG = 300;

interface ModelAction {
  type: string;
  element?: number;
  text?: string;
  /** type: how the value is worked out when the task runs (e.g. "today minus 2 days as dd.MM.yyyy"). */
  computed?: string;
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
  /** The model's plan, kept from turn to turn so it follows it. */
  plan: string | null;
  /** The last picture of the browser (base64 JPEG), sent while the model reads images. */
  screenshot: string | null;
  /** Pictures are sent: the setting is on and the model has not refused them. */
  pictures: boolean;
}

const SYSTEM_PROMPT = `You are the explorer of Botream, an RPA platform. You operate a real web browser for a person; every action you take is recorded and becomes a step of a reusable automation that will run unattended later, with other data and on other days. Work like a careful person who knows the application: do exactly what the task asks, step by step, nothing else.

Each turn you get the task, your plan, what was done so far (with what each action changed on the page), today's date in the browser, and the current page: address, title, its main visible text and the interactive elements a person can use now, numbered [n]. Elements in closed menus, behind an open dialog or pushed off the side are not listed. With a model that reads images you also get a picture of the browser with the same numbers drawn on it: use it to see the layout, which label belongs to which field, and what is open.

Answer with exactly one JSON object and nothing else:
{"thought": "<what you see and why this action>", "plan": "<the remaining steps, short>", "action": <one action>}
Actions:
- {"type": "click", "element": n}
- {"type": "type", "element": n, "text": "...", "computed": "<optional: how this value is worked out when the automation runs>"}  (replaces the field's content)
- {"type": "select", "element": n, "option": "<visible option text>"}  (only for tag select)
- {"type": "check", "element": n} / {"type": "uncheck", "element": n}
- {"type": "press", "element": n, "keys": "[ENTER]"}  (keys like [ENTER], [TAB], [ESC], [DOWN], [CTRL+A])
- {"type": "navigate", "url": "https://..."}
- {"type": "scroll", "amount": -3}  (negative scrolls down, positive up; 0 only reads the page again)
- {"type": "login", "username": n, "password": n, "submit": n}  when a login form must be filled: never type passwords; the person logs in by hand and the automation will use a credential from a vault.
- {"type": "ask_user", "question": "..."}  when only the person can go on (a captcha, a code sent to them, a choice or data you cannot work out).
- {"type": "done", "summary": "<what the automation does, or why the task cannot be done>"}

How to find the right element:
- Match fields by their label (label=..., the text written next to them), placeholder and the section they are in ("in form ...", "in dialog ..."), not by their position. Never type into a field whose label does not fit the value.
- Elements marked [frame ...] are inside a frame of the page; use them like the others.
- When the field you need is not listed: it may be further down (scroll), in a tab or section to open, or in a menu to open first.

Menus, lists, dates:
- A menu or toggle shows "expanded" or "collapsed". Before clicking a toggle, check its state: do not click an expanded menu's toggle again (that closes it). After opening a menu, its items appear in the next turn's elements; pick the item there.
- Dropdowns that are not a select (role=combobox, "opens a listbox", a field with an arrow): click it, then click the option in the list that appears next turn. Many also filter when you type into them: type part of the option text, then click the option.
- Date fields: type=date takes yyyy-MM-dd. Other date fields take the format their placeholder or the page shows (in Turkey usually dd.MM.yyyy). A read-only date field is filled by its calendar: click it (or its calendar icon), then click the day; move between months with the calendar's arrows.
- After every action check what it changed ("Done so far" says it). "nothing visible changed" means the action did not work: do not repeat it, try another way.

Values:
- Values that depend on when or how the automation runs are computed, not fixed: "2 days ago", "today", "the first day of this month", "last Friday", "the order number from the previous page". Work out the value for now from "Today in the browser", type it, and say how it is worked out in "computed", e.g. {"type": "type", "element": 4, "text": "05.10.2026", "computed": "today minus 2 days, as dd.MM.yyyy"}. The automation then computes it on every run.
- When the task needs a value it does not give (a customer name, an amount), use a realistic example: it becomes an input of the automation.

Safety:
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
    private readonly settings: SettingsService,
  ) {}

  async start(request: { prompt: string; url: string; agentId?: number | undefined; maxSteps: number }, actor: AuthUser, ipAddress: string): Promise<ExploreSessionDto> {
    const config = await this.ai.config('The AI Task Generator');
    // Exploring drives the agent machine's browser: the same agents the person may capture on.
    const agentId = await this.captures.pickAgent(agentUserOf(actor), request.agentId);
    const agent = await this.prisma.agent.findUniqueOrThrow({ where: { id: agentId }, select: { name: true } });
    if (!this.hub.agentSupports(agentId, EXPLORE_CAPABILITY)) {
      throw AppError.conflict(`Agent '${agent.name}' cannot explore: it needs the Botream Agent tray app of this version or later (the Windows service has no desktop)`);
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
      plan: null,
      screenshot: null,
      pictures: Boolean(await this.settings.get('ai.exploreScreenshots')),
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
      const opened = await this.agent(session, EXPLORE_EVENTS.start, { sessionId: session.id, url: session.startUrl, screenshot: session.pictures });
      this.record(session, opened.step);
      session.snapshot = opened.snapshot;

      while (!session.stopRequested) {
        if (session.turns >= session.maxSteps) {
          session.summary = `Stopped after ${session.maxSteps} steps; the task may be incomplete.`;
          this.note(session, 'problem', session.summary);
          break;
        }
        session.turns++;
        const { thought, plan, action } = await this.decide(session, config);
        if (thought) this.note(session, 'thought', thought);
        if (plan) session.plan = plan;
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
  private async decide(session: Session, config: AiConfig): Promise<{ thought: string; plan: string; action: ModelAction }> {
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: this.userContent(session) },
    ];
    const first = await this.complete(session, config, messages);
    let parsed = parseJsonObject(first);
    if (!parsed?.action) {
      const second = await this.ai.complete(config, [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: this.turnPrompt(session) },
        { role: 'assistant', content: first },
        { role: 'user', content: 'Answer with only the JSON object {"thought": ..., "plan": ..., "action": {...}}.' },
      ]);
      parsed = parseJsonObject(second.content);
    }
    const action = parsed?.action;
    if (!action || typeof action !== 'object' || typeof (action as ModelAction).type !== 'string') {
      throw new AppError(502, 'AI_ERROR', 'The model did not answer with an action');
    }
    return {
      thought: typeof parsed?.thought === 'string' ? parsed.thought : '',
      plan: typeof parsed?.plan === 'string' ? parsed.plan.slice(0, 1000) : '',
      action: action as ModelAction,
    };
  }

  /** The turn, with the picture of the browser while pictures are sent. */
  private userContent(session: Session): ChatMessage['content'] {
    const text = this.turnPrompt(session);
    if (!session.pictures || !session.screenshot) return text;
    return [
      { type: 'text', text },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${session.screenshot}` } },
    ];
  }

  /**
   * One answer. A model that does not read images refuses the picture (a 4xx about images or
   * content): the exploration goes on without pictures, and says so once.
   */
  private async complete(session: Session, config: AiConfig, messages: ChatMessage[]): Promise<string> {
    try {
      return (await this.ai.complete(config, messages)).content;
    } catch (error) {
      if (!(error instanceof AppError) || !session.pictures || typeof messages[1]?.content === 'string' || !refusesPictures(error.message)) throw error;
      session.pictures = false;
      this.note(session, 'info', 'The model does not read images: it goes on with the page description only.');
      return (await this.ai.complete(config, [messages[0]!, { role: 'user', content: this.turnPrompt(session) }])).content;
    }
  }

  private turnPrompt(session: Session): string {
    const page = session.snapshot;
    return [
      `Task: ${session.prompt}`,
      `Started at: ${session.startUrl}`,
      describeToday(page?.today) || null,
      session.plan ? `Your plan: ${session.plan}` : null,
      '',
      session.history.length > 0 ? `Done so far:\n${session.history.slice(-30).map((line, index) => `${index + 1}. ${line}`).join('\n')}` : 'Nothing done yet.',
      '',
      page
        ? [
            `Current page: ${page.url}`,
            `Title: ${page.title}`,
            page.dialog ? `A dialog is open: "${page.dialog}" (only its elements can be used now)` : null,
            `${page.dialog ? 'Dialog' : 'Main'} text: ${page.text.slice(0, 2500)}`,
            '',
            `Elements a person can use now${session.pictures && session.screenshot ? ' (the numbers are drawn on the picture)' : ''}:`,
            page.elements.map(describeElement).join('\n') || '(none)',
          ]
            .filter((line) => line !== null)
            .join('\n')
        : 'The page could not be read.',
    ]
      .filter((line) => line !== null)
      .join('\n');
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
        const computed = action.type === 'type' && typeof action.computed === 'string' && action.computed.trim() ? action.computed.trim().slice(0, 300) : undefined;
        const reply = await this.agent(session, EXPLORE_EVENTS.act, {
          sessionId: session.id,
          action: { type: action.type, element: target.n, text: action.text, option: action.option, keys: action.keys, perform, ...(computed ? { computed } : {}) },
        });
        if (reply.error) return this.observe(session, `${action.type} on [${target.n}] failed: ${reply.error}`, reply.snapshot);
        this.record(session, reply.step);
        const change = describeChange(session.snapshot, reply.snapshot);
        session.snapshot = reply.snapshot;
        const what = `${action.type} ${describeElement(target)}${action.text ? ` with "${action.text}"${computed ? ` (computed: ${computed})` : ''}` : action.option ? ` → "${action.option}"` : action.keys ? ` ${action.keys}` : ''}`;
        session.history.push(perform ? `${what} → ${change || 'done'}` : `${what} (recorded but not done: the person did not allow it)`);
        this.note(session, 'action', perform ? what : `Recorded without clicking: ${describeElement(target)}`);
        return;
      }
      case 'navigate':
      case 'scroll': {
        const reply = await this.agent(session, EXPLORE_EVENTS.act, { sessionId: session.id, action: { type: action.type, url: action.url, amount: action.amount ?? -3 } });
        if (reply.error) return this.observe(session, `${action.type} failed: ${reply.error}`, reply.snapshot);
        if (action.type === 'navigate' || (action.amount ?? -3) !== 0) this.record(session, reply.step);
        const change = describeChange(session.snapshot, reply.snapshot);
        session.snapshot = reply.snapshot;
        const what = action.type === 'navigate' ? `went to ${action.url}` : (action.amount ?? -3) === 0 ? 'read the page again' : `scrolled ${(action.amount ?? -3) < 0 ? 'down' : 'up'}`;
        session.history.push(change ? `${what} → ${change}` : what);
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
    const change = describeChange(session.snapshot, reply.snapshot);
    if (change && change !== 'nothing visible changed') session.history.push(`(meanwhile) ${change}`);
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

  /** One step on the agent; the picture of the browser it sends back is kept for the next turn. */
  private async agent(session: Session, event: string, payload: { action?: object } & Record<string, unknown>): Promise<AgentReply> {
    const sent = payload.action ? { ...payload, action: { ...payload.action, screenshot: session.pictures } } : payload;
    const reply = (await this.hub.requestFromAgent(session.agentId, event, sent, AGENT_STEP_TIMEOUT_MS)) as { ok?: boolean; reason?: string; result?: AgentReply } | null;
    if (!reply) throw AppError.conflict(`Agent '${session.agentName}' did not answer (offline, or the page did not load within ${AGENT_STEP_TIMEOUT_MS / 1000} s)`);
    if (!reply.ok || !reply.result) throw AppError.conflict(reply.reason ?? 'The agent could not do the step');
    session.screenshot = typeof reply.result.screenshot === 'string' ? reply.result.screenshot : null;
    return reply.result;
  }
}

interface AgentReply {
  step?: unknown;
  error?: string;
  snapshot: Snapshot;
  screenshot?: string;
}

/** The provider's answer to a picture sent to a model that only reads text. */
export function refusesPictures(message: string): boolean {
  return /image|vision|multimodal|multi-modal|content.*(type|part)|image_url|unsupported content|expected.*string/i.test(message) && /\b4\d\d\b|not support|unsupported|invalid|expected|must be/i.test(message);
}

export { describeElement };
