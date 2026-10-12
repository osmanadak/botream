import type { ClauseName, Command, CommandClause, CommandName, CommandParams } from '../types/commands.js';
import type {
  DocumentedApplication,
  DocumentedErrorHandling,
  DocumentedPath,
  FlowLine,
  TechnicalSummary,
} from '../schemas/documentation-schemas.js';
import { COMMAND_DEFINITIONS, getSpecParams, isClauseName, isCommandName, specFor } from '../dsl/command-definitions.js';
import { summarizeCommand } from '../dsl/summary.js';
import { collectVariables } from '../dsl/variables.js';
import { findReferences, isVariableReference } from '../dsl/references.js';

/** The flow outline stops after this many lines (very large tasks). */
export const FLOW_OUTLINE_LIMIT = 2000;

/** Param names whose values are secret (or may hold one): never shown, never sent to the AI. */
const SECRET_PARAM = /pass|pwd|secret|token|apikey|api_key|privatekey|connectionstring|headers/i;
/** Variable names that look secret: the values given to them are hidden too. */
const SECRET_NAME = /pass|pwd|secret|token|apikey|api_key|credential|private/i;
const HIDDEN = '***';

/** Commands that give a variable a value through --name/--value. */
const VALUE_COMMANDS = new Set<string>(['set', 'variable', 'string', 'number', 'boolean', 'list', 'dictionary', 'datetime', 'datatable', 'input']);

type Node = Command | CommandClause;

/** A node's params with secrets replaced: secret-looking params, and values given to secret-looking variables. */
export function redactParams(node: Pick<Node, 'type' | 'params'>): CommandParams {
  const hideValue = VALUE_COMMANDS.has(node.type) && SECRET_NAME.test(node.params.name ?? '');
  const params: CommandParams = {};
  for (const [name, value] of Object.entries(node.params)) {
    const secret = SECRET_PARAM.test(name) || (hideValue && (name === 'value' || name === 'default'));
    // A variable reference names where the secret comes from, which is not a secret itself.
    params[name] = secret && value !== '' && findReferences(value).length === 0 ? HIDDEN : value;
  }
  return params;
}

/** The node's discriminator value (action, type…), when its definition has one. */
function variantOf(node: Node): string | undefined {
  if (!isCommandName(node.type) && !isClauseName(node.type)) return undefined;
  const param = specFor(node.type).discriminator?.param;
  return param ? node.params[param] : undefined;
}

/** "excel open", "file copy", "loop eachfile": how a command is named in the lists. */
function commandName(node: Node): string {
  const variant = variantOf(node);
  return variant ? `${node.type} ${variant}` : node.type;
}

function nonEmpty(value: string | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

function truncate(text: string, limit = 160): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

const CONNECTION_KEYS: Readonly<Record<'server' | 'database', readonly string[]>> = {
  server: ['server', 'data source', 'datasource', 'host', 'address', 'addr', 'network address', 'hostname'],
  database: ['database', 'initial catalog', 'dbname', 'service name'],
};

/** Server and database of a connection string (`Key=Value;…`); the user and password are never read. */
export function describeConnectionString(text: string): { server: string | null; database: string | null } {
  const pairs = new Map<string, string>();
  for (const part of text.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    pairs.set(part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim());
  }
  const pick = (keys: readonly string[]) => keys.map((key) => pairs.get(key)).find((value): value is string => !!value) ?? null;
  return { server: pick(CONNECTION_KEYS.server), database: pick(CONNECTION_KEYS.database) };
}

/** The variable or global value a whole value comes from (`$conn$`, `$Global.Db$`), when it is only that. */
function wholeReference(value: string): string | null {
  return isVariableReference(value.trim()) ? value.trim() : null;
}

class Collector {
  readonly flow: FlowLine[] = [];
  flowTruncated = false;
  readonly steps: string[] = [];
  readonly comments: string[] = [];
  readonly applications = new Map<string, DocumentedApplication>();
  readonly urls = new Map<string, TechnicalSummary['urls'][number]>();
  readonly paths = new Map<string, DocumentedPath>();
  readonly databases = new Map<string, TechnicalSummary['databases'][number]>();
  readonly mailAccounts = new Map<string, TechnicalSummary['mailAccounts'][number]>();
  readonly credentials = new Map<string, TechnicalSummary['credentials'][number]>();
  readonly calledTasks = new Map<string, TechnicalSummary['calledTasks'][number]>();
  readonly queues = new Map<string, TechnicalSummary['queues'][number]>();
  readonly humanTasks: TechnicalSummary['humanTasks'] = [];
  readonly aiUses: TechnicalSummary['aiUses'] = [];
  readonly errorHandling: DocumentedErrorHandling[] = [];
  readonly categories = new Map<string, number>();
  commandCount = 0;
  blockCount = 0;
  disabledCount = 0;
  maxDepth = 0;
  /** Still reading the comments at the very start of the task. */
  private leading = true;

  visit(list: readonly Command[], depth: number, disabled: boolean, context: string | null): void {
    for (const command of list) {
      const off = disabled || command.disabled === true;
      if (depth === 0 && this.leading) {
        if (command.type === 'comment' && !off) {
          const text = nonEmpty(command.params.text);
          if (text) this.comments.push(text);
        } else if (command.type !== 'input' && command.type !== 'output') {
          this.leading = false;
        }
      }
      const isBlock = command.body !== undefined || COMMAND_DEFINITIONS[command.type]?.kind === 'block';
      this.line(command, depth, isBlock ? 'block' : 'command', off);
      this.commandCount++;
      if (isBlock) this.blockCount++;
      if (off) this.disabledCount++;
      this.maxDepth = Math.max(this.maxDepth, depth);
      const category = COMMAND_DEFINITIONS[command.type]?.category ?? 'Other';
      this.categories.set(category, (this.categories.get(category) ?? 0) + 1);

      let inner = context;
      if (command.type === 'step') {
        const description = nonEmpty(command.params.description);
        if (description && depth === 0) this.steps.push(description);
        if (description) inner = description;
      }
      // Disabled commands do not run: they are in the outline, not among what the task uses.
      if (!off) this.dependencies(command, inner);
      if (command.body) this.visit(command.body, depth + 1, off, inner);
      for (const clause of command.branches ?? []) {
        this.line(clause, depth, 'clause', off);
        this.commandCount++;
        if (!off) this.dependencies(clause, inner);
        this.visit(clause.body, depth + 1, off, inner);
      }
    }
  }

  private line(node: Node, depth: number, kind: FlowLine['kind'], disabled: boolean): void {
    if (this.flow.length >= FLOW_OUTLINE_LIMIT) {
      this.flowTruncated = true;
      return;
    }
    const safe = { ...node, params: redactParams(node) } as Node;
    this.flow.push({ depth, keyword: node.type, variant: variantOf(node) ?? null, summary: summarizeCommand(safe), kind, disabled });
  }

  private dependencies(node: Node, context: string | null): void {
    const p = node.params;
    const name = commandName(node);
    const where = (text: string) => (context ? `${context}: ${text}` : text);

    this.applicationsOf(node);
    if (node.type === 'browser' && nonEmpty(p.url) && ['open', 'navigate', 'newtab'].includes(p.action ?? '')) {
      this.urls.set(`browser ${p.url!.trim()}`, { url: p.url!.trim(), command: 'browser' });
    }
    if (node.type === 'restapi' && nonEmpty(p.url)) {
      this.urls.set(`restapi ${p.url!.trim()}`, { url: p.url!.trim(), command: 'restapi' });
    }
    this.pathsOf(node, name);
    if (node.type === 'database' && p.action === 'connect') {
      const text = p.connectionstring ?? '';
      const fromVariable = wholeReference(text);
      const parts = fromVariable ? { server: null, database: null } : describeConnectionString(text);
      const session = p.session ?? '';
      this.databases.set(`${session}\n${p.provider ?? ''}\n${parts.server ?? fromVariable ?? ''}`, { session, provider: nonEmpty(p.provider), ...parts, fromVariable });
    }
    const mailServer = nonEmpty(p.smtp) ?? nonEmpty(p.server);
    if (node.type === 'mail' || (node.type === 'loop' && p.type === 'mail')) {
      const key = [mailServer, p.port, p.vault, p.credential].join('\n');
      const account = this.mailAccounts.get(key) ?? { server: mailServer, port: nonEmpty(p.port), vault: nonEmpty(p.vault), credential: nonEmpty(p.credential), actions: [] };
      const action = node.type === 'loop' ? 'loop' : (p.action ?? '?');
      if (!account.actions.includes(action)) account.actions.push(action);
      this.mailAccounts.set(key, account);
    }
    this.credentialsOf(node, name);
    if (['runtask', 'stoptask', 'pausetask', 'resumetask'].includes(node.type) && nonEmpty(p.name)) {
      this.calledTasks.set(`${node.type}\n${p.name!.trim()}`, { name: p.name!.trim(), command: node.type });
    }
    const queue = this.pickerValue(node, 'queue');
    if (queue) {
      const entry = this.queues.get(queue) ?? { name: queue, actions: [] };
      const action = node.type === 'loop' ? 'loop' : (p.action ?? '?');
      if (!entry.actions.includes(action)) entry.actions.push(action);
      this.queues.set(queue, entry);
    }
    if (node.type === 'humantask' && (p.action === 'ask' || p.action === 'create')) {
      this.humanTasks.push({ title: p.title ?? '', action: p.action, fields: nonEmpty(p.fields) });
    }
    if (node.type === 'ai') {
      const what = p.prompt ?? p.fields ?? p.categories ?? p.instructions ?? '';
      this.aiUses.push({ action: p.action ?? '?', summary: truncate(where(what)) });
    }
    this.errorHandlingOf(node, where);
  }

  private applicationsOf(node: Node): void {
    const p = node.params;
    const add = (application: DocumentedApplication) => {
      this.applications.set([application.kind, application.variable, application.title, application.path].join('\n'), application);
    };
    if (node.type === 'window' && (p.action === 'open' || p.action === 'attach')) {
      add({ kind: p.action, variable: nonEmpty(p.output), title: nonEmpty(p.title), path: nonEmpty(p.path) });
    } else if (node.type === 'set' && p.type === 'window') {
      add({ kind: 'variable', variable: nonEmpty(p.name), title: nonEmpty(p.title), path: nonEmpty(p.path) });
    } else if (node.type === 'run' && nonEmpty(p.program)) {
      add({ kind: 'program', variable: null, title: null, path: nonEmpty(p.program) });
    } else if (node.type === 'sap' && p.action === 'logon') {
      add({ kind: 'sap', variable: nonEmpty(p.session), title: nonEmpty(p.connection), path: null });
    }
  }

  /** Every param that holds a file or folder path (Browse buttons in the editor). */
  private pathsOf(node: Node, name: string): void {
    const definitions = this.definitions(node);
    for (const definition of definitions) {
      if (!definition.pathType) continue;
      const value = nonEmpty(node.params[definition.name]);
      if (!value) continue;
      // Some params take several files: "a.pdf; b.pdf".
      const values = definition.name === 'attachment' || definition.name === 'files' ? value.split(/[;,]/).map((part) => part.trim()).filter(Boolean) : [value];
      for (const path of values) {
        const key = `${definition.pathType}\n${path.toLowerCase()}`;
        const entry = this.paths.get(key) ?? { path, kind: definition.pathType, usedBy: [] };
        if (!entry.usedBy.includes(name)) entry.usedBy.push(name);
        this.paths.set(key, entry);
      }
    }
  }

  private credentialsOf(node: Node, name: string): void {
    const vault = this.pickerValue(node, 'vault');
    const credential = this.pickerValue(node, 'vaultCredential');
    if (!vault && !credential) return;
    const key = `${vault ?? ''}\n${credential ?? ''}`;
    const entry = this.credentials.get(key) ?? { vault, credential, usedBy: [] };
    const usedBy = node.type === 'set' ? `set ${node.params.name ?? ''}`.trim() : name;
    if (!entry.usedBy.includes(usedBy)) entry.usedBy.push(usedBy);
    this.credentials.set(key, entry);
  }

  private errorHandlingOf(node: Node, where: (text: string) => string): void {
    const p = node.params;
    const safe = { ...node, params: redactParams(node) } as Node;
    if (node.type === 'try') {
      const clauses = (node as Command).branches ?? [];
      const parts = clauses.map((clause) => {
        if (clause.type !== 'catch') return clause.type;
        const variable = clause.params.error ?? clause.params.errormessage;
        const only = clause.params.errortype ? ` ${clause.params.errortype} errors` : '';
        return `catch${only}${variable ? ` → $${variable}$` : ''}`;
      });
      const first = (node as Command).body?.find((inner) => inner.type !== 'comment');
      const guarded = first ? `${commandName(first)}${summarizeCommand({ ...first, params: redactParams(first) }) ? `: ${summarizeCommand({ ...first, params: redactParams(first) })}` : ''}` : 'empty';
      this.errorHandling.push({ kind: 'try', text: truncate(where(`try (${(node as Command).body?.length ?? 0} commands, from ${guarded}) · ${parts.join(' · ') || 'no handler'}`)) });
    } else if (node.type === 'retry') {
      this.errorHandling.push({ kind: 'retry', text: truncate(where(`retry ${summarizeCommand(safe)}`)) });
    } else if (node.type === 'onerror') {
      this.errorHandling.push({ kind: 'onerror', text: truncate(summarizeCommand(safe)) });
    } else if (node.type === 'throw') {
      this.errorHandling.push({ kind: 'throw', text: truncate(where(`throw ${p.type ?? 'business'}${p.message ? `: ${redactParams(node).message}` : ''}`)) });
    }
    if (p.onerror === 'continue') {
      const summary = summarizeCommand(safe);
      this.errorHandling.push({ kind: 'continue', text: truncate(where(`${commandName(node)}${summary ? `: ${summary}` : ''}${p.errorto ? ` · error → $${p.errorto}$` : ''}`)) });
    }
    if (p.retry && p.retry !== '0' && node.type !== 'retry') {
      this.errorHandling.push({ kind: 'commandretry', text: truncate(where(`${commandName(node)} --retry:${p.retry}${p.retryinterval ? ` --retryinterval:${p.retryinterval}` : ''}`)) });
    }
  }

  private definitions(node: Node) {
    if (!isCommandName(node.type) && !isClauseName(node.type)) return [];
    return getSpecParams(specFor(node.type as CommandName | ClauseName), variantOf(node));
  }

  private pickerValue(node: Node, picker: 'vault' | 'vaultCredential' | 'queue'): string | null {
    const definition = this.definitions(node).find((param) => param.picker === picker);
    return definition ? nonEmpty(node.params[definition.name]) : null;
  }
}

/**
 * The technical summary of a task, from its commands: purpose (steps, leading comments), inputs
 * and outputs, variables, the flow as an indented outline, what it works with (applications,
 * web addresses, files, databases, mail accounts, vault credentials, other tasks, queues, human
 * tasks, AI) and how it handles errors. Secrets never get in: credentials and connections are
 * named, never read, and secret-looking values are replaced by ***.
 */
export function buildTechnicalSummary(commands: readonly Command[]): TechnicalSummary {
  const collector = new Collector();
  collector.visit(commands, 0, false, null);

  const top = commands.filter((command) => !command.disabled);
  const inputs = top
    .filter((command) => command.type === 'input')
    .map((command) => {
      const safe = redactParams(command);
      return {
        name: command.params.name ?? '',
        type: command.params.type ?? 'string',
        defaultValue: safe.default ?? null,
        required: command.params.required !== 'false',
      };
    });
  const outputs = top.filter((command) => command.type === 'output').map((command) => ({ name: command.params.name ?? '', type: command.params.type ?? 'string' }));
  const variables = collectVariables(commands)
    .filter((variable) => variable.commandId !== undefined && variable.source !== 'input' && variable.source !== 'output')
    .map((variable) => ({
      name: variable.name,
      type: variable.type ?? null,
      source: variable.source,
      initialValue:
        variable.initialValue === undefined ? null : SECRET_NAME.test(variable.name) && findReferences(variable.initialValue).length === 0 ? HIDDEN : truncate(variable.initialValue, 120),
    }));

  return {
    purpose: { steps: collector.steps, comments: collector.comments },
    inputs,
    outputs,
    variables,
    flow: collector.flow,
    flowTruncated: collector.flowTruncated,
    applications: [...collector.applications.values()],
    urls: [...collector.urls.values()],
    paths: [...collector.paths.values()],
    databases: [...collector.databases.values()],
    mailAccounts: [...collector.mailAccounts.values()],
    credentials: [...collector.credentials.values()],
    calledTasks: [...collector.calledTasks.values()],
    queues: [...collector.queues.values()],
    humanTasks: collector.humanTasks,
    aiUses: collector.aiUses,
    errorHandling: collector.errorHandling,
    statistics: {
      commands: collector.commandCount,
      blocks: collector.blockCount,
      disabled: collector.disabledCount,
      maxDepth: collector.maxDepth,
      byCategory: [...collector.categories.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)),
    },
  };
}

/** The flow outline as indented text lines ("if — File exists: C:\a.txt"). */
export function flowOutlineText(flow: readonly FlowLine[]): string[] {
  return flow.map((line) => {
    const head = line.variant ? `${line.keyword} ${line.variant}` : line.keyword;
    const summary = line.summary && line.summary.toLowerCase() !== (line.variant ?? '').toLowerCase() ? ` — ${line.summary}` : '';
    return `${'  '.repeat(line.depth)}${head}${summary}${line.disabled ? ' (disabled)' : ''}`;
  });
}
