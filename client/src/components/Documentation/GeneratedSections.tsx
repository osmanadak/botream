import type { ReactNode } from 'react';
import { Collapse, Table, Tag, type TableProps } from 'antd';
import type { TaskDocumentationDto, TechnicalSummary } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { formatDateTime } from '@/utils/format';

const none = () => <span style={{ color: palette.textSubtle }}>{t('None')}</span>;

function SmallTable<T extends object>({ rows, columns }: { rows: readonly T[]; columns: TableProps<T>['columns'] }) {
  if (rows.length === 0) return none();
  return <Table<T> size="small" pagination={false} rowKey={(_, index) => String(index)} dataSource={[...rows]} columns={columns} className="mb-3" />;
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-3">
      <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>{title}</div>
      {children}
    </div>
  );
}

const text = (value: string | null | undefined) => value ?? '—';
const code = (value: string | null | undefined) => (value ? <code style={{ fontSize: 12 }}>{value}</code> : '—');

const APPLICATION_KINDS: Record<TechnicalSummary['applications'][number]['kind'], string> = {
  open: t('Started by the task'),
  attach: t('Already open (attached)'),
  variable: t('Window variable'),
  program: t('Program run'),
  sap: t('SAP connection'),
};

const ERROR_KINDS: Record<TechnicalSummary['errorHandling'][number]['kind'], string> = {
  onerror: t('When the task fails (onerror)'),
  try: t('Try / catch'),
  retry: t('Retry block'),
  continue: t('Continues on error'),
  commandretry: t('Command retries'),
  throw: t('Raised errors'),
};

const RUN_STATUS: Readonly<Record<string, string>> = {
  Completed: t('Completed'),
  Failed: t('Failed'),
  Cancelled: t('Cancelled'),
  Running: t('Running'),
  Pending: t('Pending'),
};

function FlowOutline({ flow, truncated }: { flow: TechnicalSummary['flow']; truncated: boolean }) {
  if (flow.length === 0) return none();
  return (
    <div className="overflow-auto rounded-md p-3" style={{ background: '#fafafa', border: `1px solid ${palette.border}`, maxHeight: 480, fontSize: 12.5 }}>
      {flow.map((line, index) => (
        <div
          key={index}
          style={{
            paddingInlineStart: line.depth * 18,
            color: line.disabled ? palette.textSubtle : palette.text,
            textDecoration: line.disabled ? 'line-through' : undefined,
            fontWeight: line.kind === 'command' ? 400 : 600,
            lineHeight: 1.7,
          }}
        >
          <code style={{ color: line.kind === 'clause' ? '#7c3aed' : '#1d4ed8' }}>{line.variant ? `${line.keyword} ${line.variant}` : line.keyword}</code>
          {line.summary && line.summary.toLowerCase() !== (line.variant ?? '').toLowerCase() && <span> — {line.summary}</span>}
        </div>
      ))}
      {truncated && <div style={{ color: palette.textMuted, marginTop: 6 }}>{t('The outline shows the first {count} lines.', { count: flow.length })}</div>}
    </div>
  );
}

/** The technical summary generated from the task, in collapsible sections. */
export function GeneratedSections({ doc }: { doc: TaskDocumentationDto }) {
  const s = doc.summary;
  const dependencyParts: { key: string; title: string; count: number; content: ReactNode }[] = [
    {
      key: 'applications',
      title: t('Applications and windows'),
      count: s.applications.length,
      content: (
        <SmallTable
          rows={s.applications}
          columns={[
            { title: t('Kind'), render: (_, row) => APPLICATION_KINDS[row.kind] },
            { title: t('Variable'), render: (_, row) => code(row.variable) },
            { title: t('Title'), render: (_, row) => text(row.title) },
            { title: t('Path'), render: (_, row) => text(row.path) },
          ]}
        />
      ),
    },
    {
      key: 'urls',
      title: t('Web addresses'),
      count: s.urls.length,
      content: (
        <SmallTable
          rows={s.urls}
          columns={[
            { title: t('Address'), render: (_, row) => <span className="break-all">{row.url}</span> },
            { title: t('Used for'), width: 160, render: (_, row) => (row.command === 'browser' ? t('Browser page') : t('REST API request')) },
          ]}
        />
      ),
    },
    {
      key: 'paths',
      title: t('Files and folders'),
      count: s.paths.length,
      content: (
        <SmallTable
          rows={s.paths}
          columns={[
            { title: t('Path'), render: (_, row) => <span className="break-all">{row.path}</span> },
            { title: t('Kind'), width: 90, render: (_, row) => (row.kind === 'file' ? t('File') : t('Folder')) },
            { title: t('Used by'), render: (_, row) => row.usedBy.map((name) => <Tag key={name}>{name}</Tag>) },
          ]}
        />
      ),
    },
    {
      key: 'databases',
      title: t('Databases'),
      count: s.databases.length,
      content: (
        <SmallTable
          rows={s.databases}
          columns={[
            { title: t('Connection'), render: (_, row) => code(row.session) },
            { title: t('Provider'), render: (_, row) => text(row.provider) },
            { title: t('Server'), render: (_, row) => (row.fromVariable ? t('from {name}', { name: row.fromVariable }) : text(row.server)) },
            { title: t('Database'), render: (_, row) => text(row.database) },
          ]}
        />
      ),
    },
    {
      key: 'mail',
      title: t('E-mail accounts'),
      count: s.mailAccounts.length,
      content: (
        <SmallTable
          rows={s.mailAccounts}
          columns={[
            { title: t('Server'), render: (_, row) => text(row.server) },
            { title: t('Port'), render: (_, row) => text(row.port) },
            { title: t('Vault'), render: (_, row) => text(row.vault) },
            { title: t('Credential'), render: (_, row) => text(row.credential) },
            { title: t('Actions'), render: (_, row) => row.actions.join(', ') },
          ]}
        />
      ),
    },
    {
      key: 'credentials',
      title: t('Vaults and credentials'),
      count: s.credentials.length,
      content: (
        <SmallTable
          rows={s.credentials}
          columns={[
            { title: t('Vault'), render: (_, row) => text(row.vault) },
            { title: t('Credential'), render: (_, row) => text(row.credential) },
            { title: t('Used by'), render: (_, row) => row.usedBy.map((name) => <Tag key={name}>{name}</Tag>) },
          ]}
        />
      ),
    },
    {
      key: 'tasks',
      title: t('Called tasks'),
      count: s.calledTasks.length,
      content: (
        <SmallTable
          rows={s.calledTasks}
          columns={[
            { title: t('Task'), render: (_, row) => row.name },
            { title: t('Command'), render: (_, row) => code(row.command) },
          ]}
        />
      ),
    },
    {
      key: 'queues',
      title: t('Queues'),
      count: s.queues.length,
      content: (
        <SmallTable
          rows={s.queues}
          columns={[
            { title: t('Name'), render: (_, row) => row.name },
            { title: t('Actions'), render: (_, row) => row.actions.join(', ') },
          ]}
        />
      ),
    },
    {
      key: 'human',
      title: t('Human tasks'),
      count: s.humanTasks.length,
      content: (
        <SmallTable
          rows={s.humanTasks}
          columns={[
            { title: t('Title'), render: (_, row) => row.title },
            { title: t('Command'), render: (_, row) => code(`humantask ${row.action}`) },
            { title: t('Fields'), render: (_, row) => text(row.fields) },
          ]}
        />
      ),
    },
    {
      key: 'ai',
      title: t('AI usage'),
      count: s.aiUses.length,
      content: (
        <SmallTable
          rows={s.aiUses}
          columns={[
            { title: t('Command'), width: 140, render: (_, row) => code(`ai ${row.action}`) },
            { title: t('Used for'), render: (_, row) => row.summary },
          ]}
        />
      ),
    },
  ];
  const usedDependencies = dependencyParts.filter((part) => part.count > 0);
  const dependencyCount = usedDependencies.reduce((sum, part) => sum + part.count, 0);

  const items = [
    {
      key: 'overview',
      label: t('Overview'),
      children: (
        <>
          {doc.description && <p>{doc.description}</p>}
          {s.purpose.steps.length > 0 && (
            <Sub title={t('Main steps')}>
              <ol style={{ listStyle: 'decimal', paddingInlineStart: 22, margin: 0 }}>
                {s.purpose.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </Sub>
          )}
          {s.purpose.comments.length > 0 && (
            <Sub title={t('Notes at the start of the task')}>
              <ul style={{ listStyle: 'disc', paddingInlineStart: 22, margin: 0 }}>
                {s.purpose.comments.map((comment, index) => (
                  <li key={index}>{comment}</li>
                ))}
              </ul>
            </Sub>
          )}
          {!doc.description && s.purpose.steps.length === 0 && s.purpose.comments.length === 0 && none()}
        </>
      ),
    },
    {
      key: 'interface',
      label: `${t('Inputs and outputs')} (${s.inputs.length + s.outputs.length})`,
      children: (
        <>
          <Sub title={t('Inputs')}>
            <SmallTable
              rows={s.inputs}
              columns={[
                { title: t('Name'), render: (_, row) => code(row.name) },
                { title: t('Type'), render: (_, row) => row.type },
                { title: t('Default'), render: (_, row) => text(row.defaultValue) },
                { title: t('Required'), render: (_, row) => (row.required ? t('Yes') : t('No')) },
              ]}
            />
          </Sub>
          <Sub title={t('Outputs')}>
            <SmallTable
              rows={s.outputs}
              columns={[
                { title: t('Name'), render: (_, row) => code(row.name) },
                { title: t('Type'), render: (_, row) => row.type },
              ]}
            />
          </Sub>
        </>
      ),
    },
    {
      key: 'variables',
      label: `${t('Variables')} (${s.variables.length})`,
      children: (
        <SmallTable
          rows={s.variables}
          columns={[
            { title: t('Name'), render: (_, row) => code(row.name) },
            { title: t('Type'), render: (_, row) => text(row.type) },
            { title: t('Declared by'), render: (_, row) => row.source },
            { title: t('Initial value'), render: (_, row) => <span className="break-all">{text(row.initialValue)}</span> },
          ]}
        />
      ),
    },
    {
      key: 'flow',
      label: `${t('Process flow')} (${s.statistics.commands})`,
      children: <FlowOutline flow={s.flow} truncated={s.flowTruncated} />,
    },
    {
      key: 'dependencies',
      label: `${t('Dependencies')} (${dependencyCount})`,
      children:
        usedDependencies.length === 0
          ? none()
          : usedDependencies.map((part) => (
              <Sub key={part.key} title={part.title}>
                {part.content}
              </Sub>
            )),
    },
    {
      key: 'starts',
      label: `${t('Schedules and triggers')} (${doc.schedules.length + doc.triggers.length})`,
      children: (
        <>
          <Sub title={t('Schedules')}>
            <SmallTable
              rows={doc.schedules}
              columns={[
                { title: t('Name'), render: (_, row) => row.name },
                { title: t('Schedule'), render: (_, row) => code(row.cronExpression) },
                { title: t('Active'), render: (_, row) => (row.isActive ? t('Yes') : t('No')) },
                { title: t('Next run'), render: (_, row) => (row.nextRunAt ? formatDateTime(row.nextRunAt) : '—') },
                { title: t('Runs on'), render: (_, row) => row.target ?? t('Any free agent') },
              ]}
            />
          </Sub>
          <Sub title={t('Triggers')}>
            <SmallTable
              rows={doc.triggers}
              columns={[
                { title: t('Name'), render: (_, row) => row.name },
                { title: t('Type'), render: (_, row) => row.type },
                { title: t('Active'), render: (_, row) => (row.isActive ? t('Yes') : t('No')) },
                { title: t('Runs on'), render: (_, row) => row.target ?? t('Any free agent') },
              ]}
            />
          </Sub>
        </>
      ),
    },
    {
      key: 'errors',
      label: `${t('Error handling')} (${s.errorHandling.length})`,
      children:
        s.errorHandling.length === 0
          ? none()
          : (Object.keys(ERROR_KINDS) as (keyof typeof ERROR_KINDS)[])
              .filter((kind) => s.errorHandling.some((entry) => entry.kind === kind))
              .map((kind) => (
                <Sub key={kind} title={ERROR_KINDS[kind]}>
                  <ul style={{ listStyle: 'disc', paddingInlineStart: 22, margin: 0 }}>
                    {s.errorHandling
                      .filter((entry) => entry.kind === kind)
                      .map((entry, index) => (
                        <li key={index}>{entry.text}</li>
                      ))}
                  </ul>
                </Sub>
              )),
    },
    {
      key: 'versions',
      label: `${t('Version history')} (${doc.versions.length})`,
      children: (
        <SmallTable
          rows={doc.versions}
          columns={[
            { title: t('Version'), width: 80, render: (_, row) => `v${row.versionNumber}` },
            { title: t('Author'), render: (_, row) => row.createdBy },
            { title: t('Date'), render: (_, row) => formatDateTime(row.createdAt) },
            { title: t('Note'), render: (_, row) => text(row.notes) },
          ]}
        />
      ),
    },
    {
      key: 'statistics',
      label: t('Statistics'),
      children: (
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 md:grid-cols-3" style={{ fontSize: 13 }}>
          {[
            [t('Commands and clauses'), s.statistics.commands],
            [t('Blocks'), s.statistics.blocks],
            [t('Disabled'), s.statistics.disabled],
            [t('Deepest nesting'), s.statistics.maxDepth],
            [t('Runs (latest 100)'), doc.runs.total],
            [t('Success rate'), doc.runs.successRate === null ? '—' : `${doc.runs.successRate}%`],
            [t('Last run'), doc.runs.lastRunAt ? `${formatDateTime(doc.runs.lastRunAt)}${doc.runs.lastStatus ? ` · ${RUN_STATUS[doc.runs.lastStatus] ?? doc.runs.lastStatus}` : ''}` : '—'],
            ...s.statistics.byCategory.map((entry) => [entry.category, entry.count] as const),
          ].map(([label, value]) => (
            <div key={String(label)} className="flex justify-between gap-3" style={{ borderBottom: `1px solid ${palette.border}`, padding: '3px 0' }}>
              <span style={{ color: palette.textMuted }}>{label}</span>
              <span>{value}</span>
            </div>
          ))}
        </div>
      ),
    },
  ];

  return <Collapse items={items} defaultActiveKey={['overview', 'flow']} size="small" />;
}
