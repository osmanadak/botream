import { useMemo, useState, type ReactNode } from 'react';
import { Empty, Segmented, Tag } from 'antd';
import { CheckCircleFilled, EditOutlined } from '@ant-design/icons';
import {
  parseDsl,
  summarizeCommand,
  TASK_TEMPLATE_CATEGORIES,
  TASK_TEMPLATES,
  type Command,
  type CommandClause,
  type TaskTemplate,
  type TaskTemplateCategory,
} from '@botream/shared';
import { ClauseIconTile, CommandIconTile, commandLabel } from '@/components/Editor/commandVisuals';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { categoryText, templateText } from './templateTexts';

const CODE_FONT = "'Cascadia Code', Consolas, monospace";

interface PreviewRow {
  key: string;
  depth: number;
  node: Command | CommandClause;
  clause: boolean;
}

/** The template's blocks as the editor would list them (without the End lines). */
function previewRows(commands: readonly Command[], depth = 0, rows: PreviewRow[] = []): PreviewRow[] {
  for (const command of commands) {
    rows.push({ key: command.id, depth, node: command, clause: false });
    if (command.body) previewRows(command.body, depth + 1, rows);
    for (const clause of command.branches ?? []) {
      rows.push({ key: clause.id, depth, node: clause, clause: true });
      previewRows(clause.body, depth + 1, rows);
    }
  }
  return rows;
}

function BlocksPreview({ template }: { template: TaskTemplate }) {
  const rows = useMemo(() => {
    let next = 0;
    return previewRows(parseDsl(template.dsl, { createId: () => `p${++next}` }).commands);
  }, [template]);
  return (
    <div className="flex flex-col gap-1">
      {rows.map(({ key, depth, node, clause }) => {
        const summary = summarizeCommand(node);
        const isComment = node.type === 'comment';
        const capture = isComment && summary.startsWith('CAPTURE THIS');
        return (
          <div key={key} className="flex min-w-0 items-center gap-2" style={{ paddingLeft: depth * 18 }}>
            {clause ? <ClauseIconTile type={(node as CommandClause).type} size={20} /> : <CommandIconTile type={(node as Command).type} size={20} />}
            <span className="shrink-0" style={{ fontWeight: 600, color: palette.textStrong, fontSize: 12.5 }}>
              {commandLabel(node.type)}
            </span>
            <span
              className="truncate"
              title={summary}
              style={{ color: capture ? palette.warning : palette.textMuted, fontSize: 12.5, fontStyle: isComment ? 'italic' : undefined }}
            >
              {summary}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function TemplatePreview({ template }: { template: TaskTemplate }) {
  const [view, setView] = useState<'blocks' | 'code'>('blocks');
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div>
        <div style={{ fontWeight: 650, color: palette.textStrong, fontSize: 15 }}>{templateText(template.title)}</div>
        <div style={{ color: palette.textMuted, marginTop: 2 }}>{templateText(template.description)}</div>
      </div>
      <div className="rounded-lg px-3 py-2" style={{ background: palette.primarySoft }}>
        <div className="flex items-center gap-1.5" style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>
          <EditOutlined /> {t('To fill in before the first run')}
        </div>
        <ul className="m-0 mt-1 pl-5" style={{ color: palette.text, fontSize: 13 }}>
          {template.inputs.map((input) => (
            <li key={input}>{templateText(input)}</li>
          ))}
        </ul>
      </div>
      <Segmented<'blocks' | 'code'>
        size="small"
        value={view}
        onChange={setView}
        options={[
          { value: 'blocks', label: t('Blocks') },
          { value: 'code', label: t('Code') },
        ]}
        className="self-start"
      />
      <div className="min-h-0 flex-1 overflow-auto rounded-lg p-3" style={{ border: `1px solid ${palette.border}`, background: '#fbfcfd' }}>
        {view === 'blocks' ? (
          <BlocksPreview template={template} />
        ) : (
          <pre className="m-0" style={{ fontFamily: CODE_FONT, fontSize: 12, whiteSpace: 'pre', color: palette.text }}>
            {template.dsl}
          </pre>
        )}
      </div>
    </div>
  );
}

interface TemplateGalleryProps {
  selectedId: string | null;
  onSelect: (template: TaskTemplate) => void;
  /** Double-click on a card: use it right away. */
  onUse?: (template: TaskTemplate) => void;
  /** Height of the list and the preview. */
  height?: number;
}

/** Template cards with a category filter, and a preview (blocks or code) of the selected one. */
export function TemplateGallery({ selectedId, onSelect, onUse, height = 440 }: TemplateGalleryProps) {
  const [category, setCategory] = useState<TaskTemplateCategory | 'all'>('all');
  const shown = TASK_TEMPLATES.filter((template) => category === 'all' || template.category === category);
  const selected = TASK_TEMPLATES.find((template) => template.id === selectedId) ?? null;

  const filter = (value: TaskTemplateCategory | 'all', label: ReactNode) => (
    <Tag.CheckableTag key={value} checked={category === value} onChange={() => setCategory(value)} style={{ marginInlineEnd: 0, padding: '2px 10px', fontSize: 13 }}>
      {label}
    </Tag.CheckableTag>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {filter('all', t('All'))}
        {TASK_TEMPLATE_CATEGORIES.map((value) => filter(value, categoryText(value)))}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]" style={{ height }}>
        <div className="flex min-h-0 flex-col gap-2 overflow-auto pr-1" role="listbox" aria-label={t('Templates')}>
          {shown.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
          {shown.map((template) => {
            const active = template.id === selectedId;
            return (
              <div
                key={template.id}
                role="option"
                aria-selected={active}
                tabIndex={0}
                onClick={() => onSelect(template)}
                onDoubleClick={() => onUse?.(template)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') (active && onUse ? onUse : onSelect)(template);
                  else if (event.key === ' ') {
                    event.preventDefault();
                    onSelect(template);
                  }
                }}
                className="cursor-pointer rounded-lg px-3 py-2.5"
                style={{
                  border: `1px solid ${active ? palette.primary : palette.border}`,
                  background: active ? palette.primarySoft : palette.surface,
                  transition: 'border-color 120ms, background 120ms',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <span style={{ fontWeight: 600, color: palette.textStrong }}>{templateText(template.title)}</span>
                  {active ? <CheckCircleFilled style={{ color: palette.primary, marginTop: 3 }} /> : null}
                </div>
                <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 2 }}>{templateText(template.description)}</div>
                <Tag bordered={false} className="mt-2" style={{ marginInlineEnd: 0 }}>
                  {categoryText(template.category)}
                </Tag>
              </div>
            );
          })}
        </div>
        <div className="min-h-0">
          {selected ? (
            <TemplatePreview key={selected.id} template={selected} />
          ) : (
            <div className="flex h-full items-center justify-center rounded-lg" style={{ border: `1px dashed #d0d5dd` }}>
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('Pick a template to see its blocks')} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
