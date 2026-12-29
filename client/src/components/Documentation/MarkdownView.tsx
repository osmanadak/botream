import { useMemo, type ReactNode } from 'react';
import { Input } from 'antd';
import { parseMarkdown, type MarkdownBlock, type MarkdownInline, type MarkdownList } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

function Inlines({ parts }: { parts: readonly MarkdownInline[] }) {
  return (
    <>
      {parts.map((part, index) => {
        let node: ReactNode = part.text;
        if (part.code) {
          node = (
            <code className="rounded px-1" style={{ background: '#f3f4f6', color: '#b42318', fontSize: '0.9em' }}>
              {node}
            </code>
          );
        }
        if (part.italic) node = <em>{node}</em>;
        if (part.bold) node = <strong>{node}</strong>;
        return <span key={index}>{node}</span>;
      })}
    </>
  );
}

function List({ list }: { list: MarkdownList }) {
  const items = list.items.map((item, index) => (
    <li key={index}>
      <Inlines parts={item.inlines} />
      {item.children && <List list={item.children} />}
    </li>
  ));
  const style = { margin: '0 0 8px', paddingInlineStart: 22 };
  return list.ordered ? (
    <ol start={list.start} style={{ ...style, listStyle: 'decimal' }}>
      {items}
    </ol>
  ) : (
    <ul style={{ ...style, listStyle: 'disc' }}>{items}</ul>
  );
}

const HEADING_SIZES = { 1: 18, 2: 16, 3: 14, 4: 13 } as const;

function Block({ block }: { block: MarkdownBlock }) {
  switch (block.type) {
    case 'heading':
      return (
        <div role="heading" aria-level={block.level + 2} style={{ fontSize: HEADING_SIZES[block.level], fontWeight: 650, color: palette.textStrong, margin: '12px 0 6px' }}>
          <Inlines parts={block.inlines} />
        </div>
      );
    case 'paragraph':
      return (
        <p style={{ margin: '0 0 8px' }}>
          <Inlines parts={block.inlines} />
        </p>
      );
    case 'list':
      return <List list={block} />;
    case 'code':
      return (
        <pre className="overflow-auto rounded-md p-3" style={{ background: '#f3f4f6', fontSize: 12, margin: '0 0 8px' }}>
          {block.text}
        </pre>
      );
    case 'quote':
      return (
        <blockquote style={{ margin: '0 0 8px', paddingInlineStart: 12, borderInlineStart: `3px solid ${palette.border}`, color: palette.textMuted }}>
          <Inlines parts={block.inlines} />
        </blockquote>
      );
    case 'rule':
      return <hr style={{ border: 0, borderTop: `1px solid ${palette.border}`, margin: '8px 0' }} />;
  }
}

/** Markdown of the written documentation, rendered as elements (HTML in the text stays text). */
export function MarkdownView({ text, empty }: { text: string; empty?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  if (blocks.length === 0) return <div style={{ color: palette.textSubtle }}>{empty ?? t('Not written yet.')}</div>;
  return (
    <div className="botream-markdown" style={{ color: palette.text, lineHeight: 1.6 }}>
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}

/** A Markdown text field with its preview next to it. */
export function MarkdownEditor({ value, onChange, placeholder, label }: { value: string; onChange: (value: string) => void; placeholder: string; label: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <Input.TextArea
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoSize={{ minRows: 8, maxRows: 24 }}
        style={{ fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 13 }}
      />
      <div className="rounded-md p-3" style={{ border: `1px dashed ${palette.border}`, minHeight: 120, overflow: 'auto', maxHeight: 520 }}>
        <div style={{ color: palette.textSubtle, fontSize: 12, marginBottom: 6 }}>{t('Preview')}</div>
        <MarkdownView text={value} empty={t('Nothing to preview yet.')} />
      </div>
    </div>
  );
}
